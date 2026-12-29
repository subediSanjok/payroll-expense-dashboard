import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scrypt as callbackScrypt,
  timingSafeEqual
} from "node:crypto";
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import type { Pool } from "pg";
import { withSecurityContext, type SecurityContext } from "./security-context.js";

const sessionLifetimeMs = 8 * 60 * 60 * 1000;
const allowedRoles = new Set(["owner", "admin", "finance", "approver", "employee", "auditor"]);
const inviteRoles = new Set(["admin", "finance", "approver", "employee", "auditor"]);
const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);

export type AuthPrincipal = {
  userId: string;
  email: string;
  displayName: string;
  workspaceId: string;
  workspaceName: string;
  role: string;
  employeeId: string | null;
  allEntities: boolean;
  entityIds: string[];
  csrfToken: string;
  workspaces: Array<{ id: string; name: string; role: string }>;
};

declare global {
  namespace Express {
    interface Request {
      auth?: AuthPrincipal;
    }
  }
}

type AuthDatabase = Pick<Pool, "query" | "connect">;
type QueryDatabase = Pick<Pool, "query">;

function asyncRoute(handler: (request: Request, response: Response) => Promise<void>): RequestHandler {
  return (request, response, next) => {
    void handler(request, response).catch(next);
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function normalizeEmail(value: unknown) {
  const email = text(value)?.toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

function readPassword(value: unknown) {
  return typeof value === "string" && value.length >= 12 && value.length <= 128 ? value : null;
}

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function randomToken() {
  return randomBytes(32).toString("base64url");
}

function mfaEncryptionKey() {
  const configured = process.env.MFA_ENCRYPTION_KEY;
  if (!configured) throw new Error("MFA_ENCRYPTION_KEY is required before MFA enrollment");
  const key = configured.length === 64 && /^[a-f0-9]+$/i.test(configured)
    ? Buffer.from(configured, "hex")
    : Buffer.from(configured, "base64");
  if (key.length !== 32) throw new Error("MFA_ENCRYPTION_KEY must be a 32-byte hex or base64 key");
  return key;
}

function encryptMfaSecret(secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", mfaEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64")
  };
}

function decryptMfaSecret(ciphertext: string, iv: string, authTag: string) {
  const decipher = createDecipheriv("aes-256-gcm", mfaEncryptionKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(authTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64")),
    decipher.final()
  ]).toString("utf8");
}

function base32Encode(value: Buffer) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let buffer = 0;
  let output = "";
  for (const byte of value) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += alphabet[(buffer << (5 - bits)) & 31];
  return output;
}

function base32Decode(value: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const normalized = value.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let buffer = 0;
  const output: number[] = [];
  for (const character of normalized) {
    const index = alphabet.indexOf(character);
    if (index < 0) continue;
    buffer = (buffer << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((buffer >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

function totpCode(secret: string, timestamp = Date.now()) {
  const counter = Math.floor(timestamp / 30_000);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", base32Decode(secret)).update(counterBuffer).digest();
  const finalByte = digest[digest.length - 1];
  if (finalByte === undefined) throw new Error("TOTP HMAC returned no digest");
  const offset = finalByte & 15;
  const byte0 = digest[offset] ?? 0;
  const byte1 = digest[offset + 1] ?? 0;
  const byte2 = digest[offset + 2] ?? 0;
  const byte3 = digest[offset + 3] ?? 0;
  const binary =
    ((byte0 & 127) << 24) |
    ((byte1 & 255) << 16) |
    ((byte2 & 255) << 8) |
    (byte3 & 255);
  return String(binary % 1_000_000).padStart(6, "0");
}

function verifyTotp(secret: string, code: string) {
  if (!/^\d{6}$/.test(code)) return false;
  const now = Date.now();
  for (const step of [-1, 0, 1]) {
    if (constantTimeEqual(totpCode(secret, now + step * 30_000), code)) return true;
  }
  return false;
}

function constantTimeEqual(left: string, right: string) {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const derived = await derivePasswordKey(password, salt, 64);
  return `scrypt$32768$8$1$${salt.toString("base64")}$${derived.toString("base64")}`;
}

async function verifyPassword(password: string, encoded: string) {
  const [algorithm, n, r, p, saltValue, hashValue] = encoded.split("$");
  if (algorithm !== "scrypt" || n !== "32768" || r !== "8" || p !== "1" || !saltValue || !hashValue) {
    return false;
  }
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(saltValue, "base64");
    expected = Buffer.from(hashValue, "base64");
  } catch {
    return false;
  }
  if (salt.length !== 16 || expected.length !== 64) return false;
  const derived = await derivePasswordKey(password, salt, expected.length);
  return timingSafeEqual(derived, expected);
}

function derivePasswordKey(password: string, salt: Buffer, keyLength: number) {
  return new Promise<Buffer>((resolve, reject) => {
    callbackScrypt(password, salt, keyLength, {
      N: 32768,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024
    }, (error, derived) => {
      if (error) reject(error);
      else resolve(derived as Buffer);
    });
  });
}

function readCookie(request: Request, name: string) {
  const cookieHeader = request.headers.cookie;
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [key, ...valueParts] = part.trim().split("=");
    if (key === name) {
      const value = valueParts.join("=");
      try {
        return decodeURIComponent(value);
      } catch {
        return null;
      }
    }
  }
  return null;
}

function setSessionCookie(response: Response, token: string) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader(
    "Set-Cookie",
    `payday_session=${encodeURIComponent(token)}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${sessionLifetimeMs / 1000}${secure}`
  );
}

function clearSessionCookie(response: Response) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader(
    "Set-Cookie",
    `payday_session=; Path=/api; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secure}`
  );
}

function securityHeaders(_request: Request, response: Response, next: NextFunction) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "no-referrer");
  next();
}

function resolveRequestOrigin(request: Request): string | null {
  const trustProxy = Boolean(request.app?.get("trust proxy"));
  const forwardedHost = trustProxy ? request.get("x-forwarded-host")?.split(",")[0]?.trim() : undefined;
  const host = forwardedHost || request.get("host");
  if (!host) return null;
  const forwardedProto = trustProxy ? request.get("x-forwarded-proto")?.split(",")[0]?.trim() : undefined;
  const protocol = forwardedProto || request.protocol || "http";
  return `${protocol}://${host}`;
}

function verifyRequestOrigin(request: Request, allowedOrigins: Set<string>) {
  if (safeMethods.has(request.method)) return true;
  const origin = request.get("origin");
  if (!origin || allowedOrigins.has(origin)) return true;
  return origin === resolveRequestOrigin(request);
}

async function getMemberships(database: AuthDatabase, userId: string) {
  const result = await database.query(
    `SELECT wm.workspace_id, w.name AS workspace_name, wm.role, wm.employee_id, wm.all_entities
     FROM workspace_memberships wm
     JOIN workspaces w ON w.id = wm.workspace_id
     WHERE wm.user_id = $1 AND wm.status = 'active'
     ORDER BY wm.created_at, wm.workspace_id`,
    [userId]
  );
  return result.rows;
}

async function createSession(database: AuthDatabase, userId: string, mfaVerified = false) {
  const token = randomToken();
  const csrfToken = randomToken();
  const expiresAt = new Date(Date.now() + sessionLifetimeMs);
  await database.query(
    `INSERT INTO user_sessions (id, user_id, token_hash, csrf_token, expires_at, mfa_verified_at, mfa_method)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      `SES-${randomUUID()}`, userId, tokenHash(token), csrfToken, expiresAt,
      mfaVerified ? new Date() : null, mfaVerified ? "totp" : null
    ]
  );
  return { token, csrfToken, expiresAt };
}

async function recordLoginFailure(database: AuthDatabase, email: string, ip: string) {
  const identifiers = [
    ["email", tokenHash(email)],
    ["ip", tokenHash(ip)]
  ] as const;
  for (const [dimension, identifierHash] of identifiers) {
    await database.query(
      `INSERT INTO auth_login_limits (dimension, identifier_hash, failed_attempts, window_started_at, locked_until)
       VALUES ($1, $2, 1, now(), NULL)
       ON CONFLICT (dimension, identifier_hash) DO UPDATE
       SET failed_attempts = CASE
             WHEN auth_login_limits.window_started_at < now() - interval '15 minutes' THEN 1
             ELSE auth_login_limits.failed_attempts + 1
           END,
           window_started_at = CASE
             WHEN auth_login_limits.window_started_at < now() - interval '15 minutes' THEN now()
             ELSE auth_login_limits.window_started_at
           END,
           locked_until = CASE
             WHEN auth_login_limits.window_started_at < now() - interval '15 minutes' THEN NULL
             WHEN auth_login_limits.failed_attempts + 1 >= 5 THEN now() + interval '15 minutes'
             ELSE auth_login_limits.locked_until
           END`,
      [dimension, identifierHash]
    );
  }
}

async function checkLoginLimit(database: AuthDatabase, email: string, ip: string) {
  const result = await database.query(
    `SELECT 1
     FROM auth_login_limits
     WHERE locked_until > now()
       AND (
         (dimension = 'email' AND identifier_hash = $1)
         OR (dimension = 'ip' AND identifier_hash = $2)
       )
     LIMIT 1`,
    [tokenHash(email), tokenHash(ip)]
  );
  return Boolean(result.rowCount);
}

async function clearLoginLimit(database: AuthDatabase, email: string, ip: string) {
  await database.query(
    `DELETE FROM auth_login_limits
     WHERE (dimension = 'email' AND identifier_hash = $1)
        OR (dimension = 'ip' AND identifier_hash = $2)`,
    [tokenHash(email), tokenHash(ip)]
  );
}

async function issueLoginResponse(
  database: AuthDatabase,
  tenantDatabase: QueryDatabase,
  user: { id: string; email: string; display_name: string; mfa_required?: boolean },
  mfaCode: string | null,
  response: Response
) {
  const memberships = await getMemberships(database, user.id);
  if (memberships.length === 0) {
    response.status(403).json({ message: "This account has no active workspace membership" });
    return;
  }
  let mfaVerified = false;
  if (Boolean(user.mfa_required)) {
    if (!mfaCode) {
      response.status(403).json({ message: "A multi-factor authentication code is required", mfaRequired: true });
      return;
    }
    const totpResult = await database.query(
      "SELECT secret_ciphertext, secret_iv, secret_auth_tag FROM user_mfa_totp WHERE user_id = $1 AND status = 'enabled'",
      [user.id]
    );
    if (!totpResult.rows[0]) {
      response.status(403).json({ message: "Multi-factor authentication is required but no factor is enabled", mfaRequired: true });
      return;
    }
    const row = totpResult.rows[0];
    let secret: string;
    try {
      secret = decryptMfaSecret(
        String(row.secret_ciphertext),
        String(row.secret_iv),
        String(row.secret_auth_tag)
      );
    } catch {
      response.status(500).json({ message: "MFA secret could not be decrypted" });
      return;
    }
    if (!verifyTotp(secret, mfaCode)) {
      response.status(401).json({ message: "The multi-factor authentication code is incorrect", mfaRequired: true });
      return;
    }
    mfaVerified = true;
  }
  const session = await createSession(database, user.id, mfaVerified);
  const membership = memberships[0];
  await addAuthAuditEvent(tenantDatabase, {
    workspaceId: String(membership.workspace_id),
    userId: user.id,
    role: String(membership.role),
    employeeId: membership.employee_id == null ? null : String(membership.employee_id),
    entityIds: [],
    allEntities: membership.role === "owner" || membership.role === "admin" || Boolean(membership.all_entities)
  }, "sign_in", "session", String(user.id));
  setSessionCookie(response, session.token);
  response.json({
    user: { id: user.id, email: user.email, displayName: user.display_name },
    workspaces: memberships.map(row => ({ id: row.workspace_id, name: row.workspace_name, role: row.role })),
    selectedWorkspaceId: memberships[0].workspace_id,
    csrfToken: session.csrfToken,
    expiresAt: session.expiresAt.toISOString()
  });
}

async function resolvePrincipal(database: AuthDatabase, request: Request): Promise<AuthPrincipal | null> {
  const token = readCookie(request, "payday_session");
  if (!token || token.length > 128) return null;
  const sessionResult = await database.query(
    `SELECT s.user_id, s.csrf_token, s.mfa_verified_at, u.email, u.display_name, u.mfa_required
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > now()
       AND u.status = 'active'`,
    [tokenHash(token)]
  );
  const session = sessionResult.rows[0];
  if (!session) return null;
  if (Boolean(session.mfa_required) && session.mfa_verified_at == null) return null;
  const memberships = await getMemberships(database, String(session.user_id));
  if (memberships.length === 0) return null;
  const requestedWorkspace = request.get("x-workspace-id");
  const membership = requestedWorkspace
    ? memberships.find(row => String(row.workspace_id) === requestedWorkspace)
    : memberships[0];
  if (!membership) return null;

  const isGlobalRole = membership.role === "owner" || membership.role === "admin";
  const allEntities = isGlobalRole || Boolean(membership.all_entities);
  const entityResult = allEntities
    ? { rows: [] }
    : await database.query(
      `SELECT legal_entity_id
       FROM workspace_membership_entities
       WHERE workspace_id = $1 AND user_id = $2
       ORDER BY legal_entity_id`,
      [membership.workspace_id, session.user_id]
    );

  return {
    userId: String(session.user_id),
    email: String(session.email),
    displayName: String(session.display_name),
    workspaceId: String(membership.workspace_id),
    workspaceName: String(membership.workspace_name),
    role: String(membership.role),
    employeeId: membership.employee_id == null ? null : String(membership.employee_id),
    allEntities,
    entityIds: entityResult.rows.map(row => String(row.legal_entity_id)),
    csrfToken: String(session.csrf_token),
    workspaces: memberships.map(row => ({
      id: String(row.workspace_id),
      name: String(row.workspace_name),
      role: String(row.role)
    }))
  };
}

function validEntityIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 100 &&
    value.every(item => typeof item === "string" && item.trim().length > 0);
}

function requireWorkspaceAdmin(request: Request, response: Response) {
  const principal = request.auth;
  if (!principal) {
    response.status(401).json({ message: "Authentication required" });
    return false;
  }
  if (!["owner", "admin"].includes(principal.role)) {
    response.status(403).json({ message: "Workspace administrator permission required" });
    return false;
  }
  return true;
}

async function entityIdsAreInWorkspace(database: QueryDatabase, workspaceId: string, entityIds: string[]) {
  if (entityIds.length === 0) return true;
  const result = await database.query(
    "SELECT id FROM legal_entities WHERE workspace_id = $1 AND id = ANY($2::text[])",
    [workspaceId, entityIds]
  );
  return result.rowCount === new Set(entityIds).size;
}

export function createAuthenticationMiddleware(
  database: AuthDatabase,
  allowedOrigins: Set<string>
): RequestHandler {
  return (request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    if (!verifyRequestOrigin(request, allowedOrigins)) {
      response.status(403).json({ message: "Request origin is not allowed" });
      return;
    }
    void resolvePrincipal(database, request).then(principal => {
      if (!principal) {
        response.status(401).json({ message: "Authentication required" });
        return;
      }
      if (!safeMethods.has(request.method) && !constantTimeEqual(
        request.get("x-csrf-token") ?? "",
        principal.csrfToken
      )) {
        response.status(403).json({ message: "A valid CSRF token is required" });
        return;
      }
      request.auth = principal;
      const context: SecurityContext = {
        workspaceId: principal.workspaceId,
        userId: principal.userId,
        role: principal.role,
        employeeId: principal.employeeId,
        entityIds: principal.entityIds,
        allEntities: principal.allEntities
      };
      withSecurityContext(context, () => next());
    }).catch(next);
  };
}

export function authorizeBusinessRequest(request: Request, response: Response, next: () => void) {
  const principal = request.auth;
  if (!principal) {
    response.status(401).json({ message: "Authentication required" });
    return;
  }
  const { role } = principal;
  const path = request.path.replace(/^\/api(?=\/|$)/, "");
  const method = request.method;

  if (["owner", "admin"].includes(role)) {
    next();
    return;
  }

  const isRead = safeMethods.has(method);
  const isPayroll = path.startsWith("/payroll") || path.startsWith("/employees/") && path.includes("compensation-components");
  const isExpenses = path.startsWith("/expenses");
  const isBudget = path.startsWith("/budgets");
  const isCurrency = ["/reporting-currency", "/exchange-rates", "/reporting-conversions"].includes(path);
  const isOrganization = path.startsWith("/legal-entities") || path.startsWith("/departments");
  const isEmployee = path === "/employees" || /^\/employees\/[^/]+$/.test(path);
  const isCompliance = path.startsWith("/compliance");
  const isAccounting = path.startsWith("/accounting");

  let allowed = false;
  if (role === "auditor") {
    allowed = isRead;
  } else if (role === "employee") {
    allowed = isRead && (path === "/employees" || path.startsWith("/expenses") ||
      /^\/employees\/[^/]+\/compensation-components$/.test(path));
    if (path === "/reporting-conversions" && method === "POST") allowed = true;
    if (path === "/expenses" && method === "POST") allowed = true;
    if (/^\/expenses\/[^/]+$/.test(path) && ["PUT", "DELETE"].includes(method)) allowed = true;
  } else if (role === "finance") {
    allowed = isRead || isExpenses || isBudget || isCurrency || isCompliance || isAccounting || isPayroll && !isOrganization;
    if (/^\/accounting\/general-ledger\/journals\/[^/]+\/(approve|post)$/.test(path) && method === "POST") {
      allowed = false;
    }
    if (isOrganization || isEmployee && !isRead) allowed = false;
    if (path.includes("/approve") || path.includes("/reject") || path.endsWith("/decision")) {
      allowed = false;
    }
  } else if (role === "approver") {
    allowed = isRead;
    if (path.endsWith("/decision") && method === "POST") allowed = true;
    if (/\/payroll\/periods\/[^/]+\/(approve|reject)$/.test(path) && method === "POST") allowed = true;
    if (/^\/compliance\/rules\/[^/]+\/approve$/.test(path) && method === "POST") allowed = true;
    if (/^\/accounting\/general-ledger\/journals\/[^/]+\/(approve|post)$/.test(path) && method === "POST") {
      allowed = true;
    }
  }

  if (!allowed) {
    response.status(403).json({ message: "Your workspace role does not allow this action" });
    return;
  }
  next();
}

export function createAuthRouter(
  database: AuthDatabase,
  tenantDatabase: QueryDatabase,
  allowedOrigins: Set<string>,
  frontendUrl: string | null = null
) {
  const router = Router();
  router.use(securityHeaders);
  router.use((request, response, next) => {
    if (!verifyRequestOrigin(request, allowedOrigins)) {
      response.status(403).json({ message: "Request origin is not allowed" });
      return;
    }
    next();
  });

  router.post("/bootstrap", asyncRoute(async (request, response) => {
    const setupSecret = process.env.BOOTSTRAP_SETUP_TOKEN;
    if (!setupSecret) {
      response.status(503).json({ message: "Owner setup is disabled because BOOTSTRAP_SETUP_TOKEN is not configured" });
      return;
    }
    const body = request.body;
    const email = isRecord(body) ? normalizeEmail(body.email) : null;
    const displayName = isRecord(body) ? text(body.displayName) : null;
    const password = isRecord(body) ? readPassword(body.password) : null;
    const suppliedSecret = isRecord(body) ? text(body.setupToken) : null;
    const workspaceName = isRecord(body) ? text(body.workspaceName) : null;
    if (!email || !displayName || displayName.length > 120 || !password || !suppliedSecret || !workspaceName || workspaceName.length > 120) {
      response.status(400).json({ message: "Provide a valid owner name, email, password (12–128 characters), workspace name, and setup token" });
      return;
    }
    if (!constantTimeEqual(suppliedSecret, setupSecret)) {
      response.status(403).json({ message: "Invalid owner setup token" });
      return;
    }
    const client = await database.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(784231906)");
      const state = await client.query("SELECT completed_at FROM bootstrap_state WHERE id = true FOR UPDATE");
      const users = await client.query("SELECT count(*)::int AS user_count FROM users");
      if (state.rows[0]?.completed_at || Number(users.rows[0]?.user_count) > 0) {
        await client.query("ROLLBACK");
        response.status(409).json({ message: "Owner setup has already been completed" });
        return;
      }
      const passwordHash = await hashPassword(password);
      const userId = `USR-${randomUUID()}`;
      const workspaceId = "WS-DEFAULT";
      const user = await client.query(
        `INSERT INTO users (id, email, display_name, password_hash)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, display_name`,
        [userId, email, displayName, passwordHash]
      );
      await client.query(
        `SELECT
           set_config('app.workspace_id', $1, true),
           set_config('app.user_id', $2, true),
           set_config('app.role', 'owner', true),
           set_config('app.employee_id', '', true),
           set_config('app.entity_ids', '', true),
           set_config('app.all_entities', 'true', true)`,
        [workspaceId, userId]
      );
      const updatedWorkspace = await client.query(
        "UPDATE workspaces SET name = $1 WHERE id = $2 RETURNING id",
        [workspaceName, workspaceId]
      );
      if (!updatedWorkspace.rowCount) throw new Error("Default workspace was not initialized");
      await client.query(
        `INSERT INTO workspace_memberships (workspace_id, user_id, role, all_entities)
         VALUES ($1, $2, 'owner', true)`,
        [workspaceId, userId]
      );
      await client.query("UPDATE bootstrap_state SET completed_at = now() WHERE id = true");
      const token = randomToken();
      const csrfToken = randomToken();
      const expiresAt = new Date(Date.now() + sessionLifetimeMs);
      await client.query(
        `INSERT INTO user_sessions (id, user_id, token_hash, csrf_token, expires_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [`SES-${randomUUID()}`, userId, tokenHash(token), csrfToken, expiresAt]
      );
      await client.query("COMMIT");
      setSessionCookie(response, token);
      response.status(201).json({
        user: { id: user.rows[0].id, email: user.rows[0].email, displayName: user.rows[0].display_name },
        workspaces: [{ id: workspaceId, name: workspaceName, role: "owner" }],
        selectedWorkspaceId: workspaceId,
        csrfToken,
        expiresAt: expiresAt.toISOString()
      });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }));

  router.post("/login", asyncRoute(async (request, response) => {
    const body = request.body;
    const email = isRecord(body) ? normalizeEmail(body.email) : null;
    const password = isRecord(body) && typeof body.password === "string" && body.password.length <= 128
      ? body.password
      : null;
    const mfaCode = isRecord(body) && typeof body.mfaCode === "string" ? body.mfaCode.trim() : null;
    if (!email || !password) {
      response.status(400).json({ message: "Provide a valid email address and password" });
      return;
    }
    const ip = request.ip || "unknown";
    if (await checkLoginLimit(database, email, ip)) {
      response.status(429).json({ message: "Too many failed sign-in attempts. Try again in 15 minutes." });
      return;
    }
    const userResult = await database.query(
      `SELECT id, email, display_name, password_hash, mfa_required
       FROM users
       WHERE lower(email) = $1 AND status = 'active'
       LIMIT 1`,
      [email]
    );
    const user = userResult.rows[0];
    const passwordMatches = await verifyPassword(
      password,
      user ? String(user.password_hash) : await hashPassword(randomToken())
    );
    if (!user || !passwordMatches) {
      await recordLoginFailure(database, email, ip);
      response.status(401).json({ message: "Email or password is incorrect" });
      return;
    }
    await clearLoginLimit(database, email, ip);
    await issueLoginResponse(database, tenantDatabase, user, mfaCode, response);
  }));

  router.post("/invitations/accept", asyncRoute(async (request, response) => {
    const body = request.body;
    const token = isRecord(body) ? text(body.token) : null;
    const password = isRecord(body) ? readPassword(body.password) : null;
    const displayName = isRecord(body) ? text(body.displayName) : null;
    if (!token || token.length > 128 || !password) {
      response.status(400).json({ message: "A valid invitation token and password of at least 12 characters are required" });
      return;
    }
    const client = await database.connect();
    let responseUser: { id: string; email: string; display_name: string } | null = null;
    try {
      await client.query("BEGIN");
      const invitationResult = await client.query(
        `SELECT invitation.*, workspace.name AS workspace_name
         FROM workspace_invitations invitation
         JOIN workspaces workspace ON workspace.id = invitation.workspace_id
         WHERE invitation.token_hash = $1
           AND invitation.accepted_at IS NULL
           AND invitation.expires_at > now()
         FOR UPDATE OF invitation`,
        [tokenHash(token)]
      );
      const invitation = invitationResult.rows[0];
      if (!invitation) {
        await client.query("ROLLBACK");
        response.status(400).json({ message: "Invitation is invalid or expired" });
        return;
      }
      const existingUserResult = await client.query(
        "SELECT id, email, display_name, password_hash FROM users WHERE lower(email) = lower($1) FOR UPDATE",
        [invitation.email]
      );
      const existingUser = existingUserResult.rows[0];
      if (existingUser && !await verifyPassword(password, String(existingUser.password_hash))) {
        await client.query("ROLLBACK");
        response.status(401).json({ message: "Sign in with the password for your existing account to join this workspace" });
        return;
      }
      if (existingUser && existingUser.status !== "active") {
        await client.query("ROLLBACK");
        response.status(403).json({ message: "This account is disabled" });
        return;
      }
      if (!existingUser && (!displayName || displayName.length > 120)) {
        await client.query("ROLLBACK");
        response.status(400).json({ message: "A display name is required for a new account" });
        return;
      }
      const userId = existingUser?.id ?? `USR-${randomUUID()}`;
      const userResult = existingUser
        ? { rows: [existingUser] }
        : await client.query(
          `INSERT INTO users (id, email, display_name, password_hash)
           VALUES ($1, $2, $3, $4)
           RETURNING id, email, display_name`,
          [userId, invitation.email, displayName, await hashPassword(password)]
        );
      await client.query(
        `SELECT
           set_config('app.workspace_id', $1, true),
           set_config('app.user_id', $2, true),
           set_config('app.role', 'admin', true),
           set_config('app.employee_id', '', true),
           set_config('app.entity_ids', '', true),
           set_config('app.all_entities', 'true', true)`,
        [invitation.workspace_id, invitation.created_by]
      );
      const scopeResult = await client.query(
        "SELECT legal_entity_id FROM workspace_invitation_entities WHERE invitation_id = $1",
        [invitation.id]
      );
      await client.query(
        `INSERT INTO workspace_memberships (workspace_id, user_id, role, employee_id, all_entities)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, user_id) DO NOTHING`,
        [invitation.workspace_id, userId, invitation.role, invitation.employee_id, invitation.all_entities]
      );
      if (!invitation.all_entities) {
        for (const row of scopeResult.rows) {
          await client.query(
            `INSERT INTO workspace_membership_entities (workspace_id, user_id, legal_entity_id)
             VALUES ($1, $2, $3)
             ON CONFLICT DO NOTHING`,
            [invitation.workspace_id, userId, row.legal_entity_id]
          );
        }
      }
      if (invitation.employee_id) {
        await client.query(
          `UPDATE employees
           SET user_id = $1
           WHERE workspace_id = $2 AND id = $3 AND (user_id IS NULL OR user_id = $1)`,
          [userId, invitation.workspace_id, invitation.employee_id]
        );
      }
      await client.query("UPDATE workspace_invitations SET accepted_at = now() WHERE id = $1", [invitation.id]);
      const rawToken = randomToken();
      const csrfToken = randomToken();
      const expiresAt = new Date(Date.now() + sessionLifetimeMs);
      await client.query(
        `INSERT INTO user_sessions (id, user_id, token_hash, csrf_token, expires_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [`SES-${randomUUID()}`, userId, tokenHash(rawToken), csrfToken, expiresAt]
      );
      responseUser = {
        id: String(userResult.rows[0].id),
        email: String(userResult.rows[0].email),
        display_name: String(userResult.rows[0].display_name)
      };
      await client.query("COMMIT");
      setSessionCookie(response, rawToken);
      response.status(201).json({
        user: { id: responseUser.id, email: responseUser.email, displayName: responseUser.display_name },
        workspaces: [{ id: invitation.workspace_id, name: invitation.workspace_name, role: invitation.role }],
        selectedWorkspaceId: invitation.workspace_id,
        csrfToken,
        expiresAt: expiresAt.toISOString()
      });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }));

  router.post("/password-reset/complete", asyncRoute(async (request, response) => {
    const body = request.body;
    const token = isRecord(body) ? text(body.token) : null;
    const password = isRecord(body) ? readPassword(body.password) : null;
    if (!token || token.length > 128 || !password) {
      response.status(400).json({ message: "A valid reset token and password of at least 12 characters are required" });
      return;
    }
    const client = await database.connect();
    try {
      await client.query("BEGIN");
      const reset = await client.query(
        `SELECT id, user_id, workspace_id FROM password_reset_tokens
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
         FOR UPDATE`,
        [tokenHash(token)]
      );
      if (!reset.rows[0]) {
        await client.query("ROLLBACK");
        response.status(400).json({ message: "Reset token is invalid or expired" });
        return;
      }
      await client.query(
        `SELECT
           set_config('app.workspace_id', $1, true),
           set_config('app.user_id', $2, true),
           set_config('app.role', 'admin', true),
           set_config('app.employee_id', '', true),
           set_config('app.entity_ids', '', true),
           set_config('app.all_entities', 'true', true)`,
        [reset.rows[0].workspace_id, reset.rows[0].user_id]
      );
      await client.query(
        "UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2",
        [await hashPassword(password), reset.rows[0].user_id]
      );
      await client.query(
        "UPDATE password_reset_tokens SET used_at = now() WHERE id = $1",
        [reset.rows[0].id]
      );
      await client.query(
        "UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
        [reset.rows[0].user_id]
      );
      await client.query("COMMIT");
      clearSessionCookie(response);
      response.json({ message: "Password updated. Sign in with your new password." });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }));

  const requireAuth = createAuthenticationMiddleware(database, allowedOrigins);
  const authOnly: RequestHandler[] = [requireAuth];

  router.get("/session", ...authOnly, (request, response) => {
    const principal = request.auth!;
    response.json({
      user: { id: principal.userId, email: principal.email, displayName: principal.displayName },
      workspaces: principal.workspaces,
      selectedWorkspaceId: principal.workspaceId,
      csrfToken: principal.csrfToken,
      role: principal.role,
      entityIds: principal.entityIds,
      allEntities: principal.allEntities,
      expiresAt: null
    });
  });

  router.get("/mfa/status", ...authOnly, asyncRoute(async (request, response) => {
    const principal = request.auth!;
    const result = await database.query(
      "SELECT status, confirmed_at, created_at FROM user_mfa_totp WHERE user_id = $1",
      [principal.userId]
    );
    const factor = result.rows[0];
    response.json({
      required: factor?.status === "enabled",
      status: factor?.status ?? "not_configured",
      confirmedAt: factor?.confirmed_at ?? null
    });
  }));

  router.post("/mfa/enroll", ...authOnly, asyncRoute(async (request, response) => {
    const principal = request.auth!;
    const secret = base32Encode(randomBytes(20));
    const encrypted = encryptMfaSecret(secret);
    const result = await database.query(
      `INSERT INTO user_mfa_totp (
         id, workspace_id, user_id, secret_ciphertext, secret_iv, secret_auth_tag, status
       ) VALUES ($1,$2,$3,$4,$5,$6,'pending')
       ON CONFLICT (workspace_id, user_id)
       DO UPDATE SET secret_ciphertext = EXCLUDED.secret_ciphertext,
                     secret_iv = EXCLUDED.secret_iv,
                     secret_auth_tag = EXCLUDED.secret_auth_tag,
                     status = 'pending',
                     confirmed_at = NULL,
                     updated_at = now()
       RETURNING id`,
      [
        `MFA-${randomUUID()}`, principal.workspaceId, principal.userId,
        encrypted.ciphertext, encrypted.iv, encrypted.authTag
      ]
    );
    const issuer = encodeURIComponent(process.env.MFA_ISSUER_NAME || "Payday");
    const account = encodeURIComponent(principal.email);
    response.status(201).json({
      id: result.rows[0].id,
      status: "pending",
      secret,
      otpauthUri: `otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}&digits=6&period=30`
    });
  }));

  router.post("/mfa/confirm", ...authOnly, asyncRoute(async (request, response) => {
    const principal = request.auth!;
    const code = isRecord(request.body) && typeof request.body.code === "string"
      ? request.body.code.trim()
      : "";
    const result = await database.query(
      "SELECT secret_ciphertext, secret_iv, secret_auth_tag FROM user_mfa_totp WHERE user_id = $1 AND status = 'pending'",
      [principal.userId]
    );
    if (!result.rows[0]) throw new Error("No pending MFA enrollment was found");
    const row = result.rows[0];
    const secret = decryptMfaSecret(
      String(row.secret_ciphertext),
      String(row.secret_iv),
      String(row.secret_auth_tag)
    );
    if (!verifyTotp(secret, code)) {
      response.status(401).json({ message: "The MFA code is incorrect" });
      return;
    }
    await tenantDatabase.query(
      "UPDATE user_mfa_totp SET status = 'enabled', confirmed_at = now(), updated_at = now() WHERE user_id = $1",
      [principal.userId]
    );
    await tenantDatabase.query(
      "UPDATE users SET mfa_required = true, updated_at = now() WHERE id = $1",
      [principal.userId]
    );
    response.json({ required: true, status: "enabled", confirmedAt: new Date().toISOString() });
  }));

  router.post("/logout", ...authOnly, asyncRoute(async (request, response) => {
    const token = readCookie(request, "payday_session");
    if (token) {
      await database.query(
        "UPDATE user_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL",
        [tokenHash(token)]
      );
    }
    const principal = request.auth!;
    await addAuthAuditEvent(tenantDatabase, {
      workspaceId: principal.workspaceId,
      userId: principal.userId,
      role: principal.role,
      employeeId: principal.employeeId,
      entityIds: principal.entityIds,
      allEntities: principal.allEntities
    }, "sign_out", "session", principal.userId);
    clearSessionCookie(response);
    response.json({ message: "Signed out" });
  }));

  router.get("/workspace", ...authOnly, asyncRoute(async (request, response) => {
    const principal = request.auth!;
    const result = await database.query(
      "SELECT id, name, created_at FROM workspaces WHERE id = $1",
      [principal.workspaceId]
    );
    if (!result.rows[0]) {
      response.status(404).json({ message: "Workspace not found" });
      return;
    }
    response.json(result.rows[0]);
  }));

  router.patch("/workspace", ...authOnly, asyncRoute(async (request, response) => {
    if (!requireWorkspaceAdmin(request, response)) return;
    const name = isRecord(request.body) ? text(request.body.name) : null;
    if (!name || name.length > 120) {
      response.status(400).json({ message: "Workspace name must be between 1 and 120 characters" });
      return;
    }
    const principal = request.auth!;
    const result = await tenantDatabase.query(
      "UPDATE workspaces SET name = $1 WHERE id = $2 RETURNING id, name, created_at",
      [name, principal.workspaceId]
    );
    response.json(result.rows[0]);
  }));

  router.post("/workspaces", ...authOnly, asyncRoute(async (request, response) => {
    if (!requireWorkspaceAdmin(request, response)) return;
    const name = isRecord(request.body) ? text(request.body.name) : null;
    if (!name || name.length > 120) {
      response.status(400).json({ message: "Workspace name must be between 1 and 120 characters" });
      return;
    }
    const principal = request.auth!;
    const workspaceId = `WS-${randomUUID()}`;
    const client = await database.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `SELECT
           set_config('app.workspace_id', $1, true),
           set_config('app.user_id', $2, true),
           set_config('app.role', 'owner', true),
           set_config('app.employee_id', '', true),
           set_config('app.entity_ids', '', true),
           set_config('app.all_entities', 'true', true)`,
        [workspaceId, principal.userId]
      );
      await client.query("INSERT INTO workspaces (id, name) VALUES ($1, $2)", [workspaceId, name]);
      await client.query(
        `INSERT INTO workspace_memberships (workspace_id, user_id, role, all_entities)
         VALUES ($1, $2, 'owner', true)`,
        [workspaceId, principal.userId]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    response.status(201).json({ id: workspaceId, name, role: "owner" });
  }));

  router.get("/members", ...authOnly, asyncRoute(async (request, response) => {
    const principal = request.auth!;
    if (!["owner", "admin", "auditor"].includes(principal.role)) {
      response.status(403).json({ message: "Workspace member list permission required" });
      return;
    }
    const result = await database.query(
      `SELECT u.id, u.email, u.display_name, u.status, wm.role, wm.employee_id,
              wm.all_entities, wm.created_at
       FROM workspace_memberships wm
       JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = $1 AND wm.status = 'active'
       ORDER BY lower(u.display_name), lower(u.email)`,
      [principal.workspaceId]
    );
    const members = await Promise.all(result.rows.map(async row => {
      const entityIds = row.all_entities
        ? []
        : (await database.query(
          `SELECT legal_entity_id FROM workspace_membership_entities
           WHERE workspace_id = $1 AND user_id = $2
           ORDER BY legal_entity_id`,
          [principal.workspaceId, row.id]
        )).rows.map(entity => entity.legal_entity_id);
      return {
        id: row.id,
        email: row.email,
        displayName: row.display_name,
        status: row.status,
        role: row.role,
        employeeId: row.employee_id,
        allEntities: row.all_entities,
        entityIds,
        createdAt: row.created_at
      };
    }));
    response.json(members);
  }));

  router.post("/invitations", ...authOnly, asyncRoute(async (request, response) => {
    if (!requireWorkspaceAdmin(request, response)) return;
    const body = request.body;
    const email = isRecord(body) ? normalizeEmail(body.email) : null;
    const role = isRecord(body) ? body.role : null;
    const allEntities = isRecord(body) ? body.allEntities !== false : true;
    const entityIds = isRecord(body) && validEntityIds(body.entityIds) ? [...new Set(body.entityIds)] : [];
    const employeeId = isRecord(body) ? text(body.employeeId) : null;
    if (!email || typeof role !== "string" || !inviteRoles.has(role) ||
      (!allEntities && entityIds.length === 0) ||
      (role === "employee" && !employeeId)) {
      response.status(400).json({ message: "Provide an email, permitted role, and valid entity scope; employee invitations must link an employee record" });
      return;
    }
    const principal = request.auth!;
    if (principal.role === "admin" && role === "admin") {
      response.status(403).json({ message: "Only an owner can invite another workspace administrator" });
      return;
    }
    if (!await entityIdsAreInWorkspace(tenantDatabase, principal.workspaceId, entityIds)) {
      response.status(400).json({ message: "One or more legal entities are outside this workspace" });
      return;
    }
    if (employeeId) {
      const employee = await tenantDatabase.query(
        "SELECT id, user_id FROM employees WHERE workspace_id = $1 AND id = $2",
        [principal.workspaceId, employeeId]
      );
      if (!employee.rows[0] || employee.rows[0].user_id) {
        response.status(400).json({ message: "Choose an unlinked employee in this workspace" });
        return;
      }
    }
    const token = randomToken();
    const invitationId = `INV-${randomUUID()}`;
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
    const client = await database.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `SELECT
           set_config('app.workspace_id', $1, true),
           set_config('app.user_id', $2, true),
           set_config('app.role', $3, true),
           set_config('app.employee_id', $4, true),
           set_config('app.entity_ids', $5, true),
           set_config('app.all_entities', $6, true)`,
        [
          principal.workspaceId, principal.userId, principal.role,
          principal.employeeId ?? "", principal.entityIds.join(","),
          principal.allEntities ? "true" : "false"
        ]
      );
      await client.query(
        `UPDATE workspace_invitations
         SET accepted_at = now()
         WHERE workspace_id = $1 AND lower(email) = $2 AND accepted_at IS NULL`,
        [principal.workspaceId, email]
      );
      await client.query(
        `INSERT INTO workspace_invitations (
           id, workspace_id, email, role, employee_id, all_entities, token_hash, expires_at, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [invitationId, principal.workspaceId, email, role, employeeId, allEntities, tokenHash(token), expiresAt, principal.userId]
      );
      if (!allEntities) {
        for (const entityId of entityIds) {
          await client.query(
            "INSERT INTO workspace_invitation_entities (invitation_id, workspace_id, legal_entity_id) VALUES ($1, $2, $3)",
            [invitationId, principal.workspaceId, entityId]
          );
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    const baseFrontendUrl = frontendUrl || resolveRequestOrigin(request) || "http://localhost:5173";
    const inviteUrl = new URL("/", baseFrontendUrl);
    inviteUrl.searchParams.set("invite", token);
    response.status(201).json({
      id: invitationId,
      email,
      role,
      expiresAt: expiresAt.toISOString(),
      inviteUrl: inviteUrl.toString(),
      token
    });
  }));

  router.post("/members/:userId/password-reset", ...authOnly, asyncRoute(async (request, response) => {
    if (!requireWorkspaceAdmin(request, response)) return;
    const principal = request.auth!;
    const targetUserId = request.params.userId;
    const membership = await database.query(
      "SELECT user_id FROM workspace_memberships WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'",
      [principal.workspaceId, targetUserId]
    );
    if (!membership.rowCount) {
      response.status(404).json({ message: "Workspace member not found" });
      return;
    }
    const token = randomToken();
    const baseFrontendUrl = frontendUrl || resolveRequestOrigin(request) || "http://localhost:5173";
    const resetUrl = new URL("/", baseFrontendUrl);
    resetUrl.searchParams.set("reset", token);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await tenantDatabase.query(
      `UPDATE password_reset_tokens
       SET used_at = now()
       WHERE user_id = $1 AND workspace_id = $2 AND used_at IS NULL`,
      [targetUserId, principal.workspaceId]
    );
    await tenantDatabase.query(
      `INSERT INTO password_reset_tokens (id, user_id, workspace_id, token_hash, expires_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [`RST-${randomUUID()}`, targetUserId, principal.workspaceId, tokenHash(token), expiresAt, principal.userId]
    );
    response.status(201).json({ resetUrl: resetUrl.toString(), expiresAt: expiresAt.toISOString() });
  }));

  router.patch("/members/:userId/role", ...authOnly, asyncRoute(async (request, response) => {
    if (!requireWorkspaceAdmin(request, response)) return;
    const principal = request.auth!;
    const body = request.body;
    const role = isRecord(body) ? body.role : null;
    const allEntities = isRecord(body) ? body.allEntities !== false : true;
    const entityIds = isRecord(body) && validEntityIds(body.entityIds) ? [...new Set(body.entityIds)] : [];
    if (typeof role !== "string" || !allowedRoles.has(role) || (!allEntities && entityIds.length === 0)) {
      response.status(400).json({ message: "Provide a valid role and entity scope" });
      return;
    }
    if ((role === "owner" || role === "admin") && principal.role !== "owner") {
      response.status(403).json({ message: "Only an owner can assign owner or administrator roles" });
      return;
    }
    const userId = request.params.userId;
    if (!await entityIdsAreInWorkspace(tenantDatabase, principal.workspaceId, entityIds)) {
      response.status(400).json({ message: "One or more legal entities are outside this workspace" });
      return;
    }
    const client = await database.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `SELECT
           set_config('app.workspace_id', $1, true),
           set_config('app.user_id', $2, true),
           set_config('app.role', $3, true),
           set_config('app.employee_id', $4, true),
           set_config('app.entity_ids', $5, true),
           set_config('app.all_entities', $6, true)`,
        [
          principal.workspaceId, principal.userId, principal.role,
          principal.employeeId ?? "", principal.entityIds.join(","),
          principal.allEntities ? "true" : "false"
        ]
      );
      await client.query("SELECT id FROM workspaces WHERE id = $1 FOR UPDATE", [principal.workspaceId]);
      const current = await client.query(
        `SELECT role FROM workspace_memberships
         WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'
         FOR UPDATE`,
        [principal.workspaceId, userId]
      );
      if (!current.rowCount) {
        await client.query("ROLLBACK");
        response.status(404).json({ message: "Workspace member not found" });
        return;
      }
      const currentRole = String(current.rows[0].role);
      if (["owner", "admin"].includes(currentRole) && principal.role !== "owner") {
        await client.query("ROLLBACK");
        response.status(403).json({ message: "Only an owner can modify an owner or administrator membership" });
        return;
      }
      if (currentRole === "owner" && role !== "owner") {
        const owners = await client.query(
          "SELECT count(*)::int AS count FROM workspace_memberships WHERE workspace_id = $1 AND role = 'owner' AND status = 'active'",
          [principal.workspaceId]
        );
        if (Number(owners.rows[0].count) <= 1) {
          await client.query("ROLLBACK");
          response.status(409).json({ message: "A workspace must retain at least one owner" });
          return;
        }
      }
      await client.query(
        `UPDATE workspace_memberships
         SET role = $1, all_entities = $2
         WHERE workspace_id = $3 AND user_id = $4`,
        [role, allEntities, principal.workspaceId, userId]
      );
      await client.query(
        "DELETE FROM workspace_membership_entities WHERE workspace_id = $1 AND user_id = $2",
        [principal.workspaceId, userId]
      );
      if (!allEntities) {
        for (const entityId of entityIds) {
          await client.query(
            `INSERT INTO workspace_membership_entities (workspace_id, user_id, legal_entity_id)
             VALUES ($1, $2, $3)`,
            [principal.workspaceId, userId, entityId]
          );
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    response.json({ message: "Workspace role and entity scope updated" });
  }));

  router.get("/audit-events", ...authOnly, asyncRoute(async (request, response) => {
    const principal = request.auth!;
    if (!["owner", "admin", "auditor"].includes(principal.role)) {
      response.status(403).json({ message: "Audit log access is restricted to workspace administrators and auditors" });
      return;
    }
    const parsedLimit = Number(request.query.limit ?? 100);
    const limit = Number.isInteger(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 200) : 100;
    const result = await tenantDatabase.query(
      `SELECT a.id, a.action, a.resource_type, a.resource_id, a.legal_entity_id,
              a.changed_fields, a.created_at, u.email AS actor_email, u.display_name AS actor_name
       FROM audit_events a
       LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.workspace_id = $1
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT $2`,
      [principal.workspaceId, limit]
    );
    response.json(result.rows);
  }));

  return router;
}

export function isAllowedOrigin(origin: string, allowedOrigins: Set<string>) {
  return allowedOrigins.has(origin);
}

export function addAuthAuditEvent(
  database: QueryDatabase,
  context: SecurityContext,
  action: string,
  resourceType: string,
  resourceId: string | null = null
) {
  return withSecurityContext(context, () => database.query(
    `INSERT INTO audit_events (workspace_id, actor_id, action, resource_type, resource_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [context.workspaceId, context.userId, action, resourceType, resourceId]
  ));
}
