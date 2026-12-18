import { randomUUID } from "node:crypto";
import { Router, type Request, type RequestHandler, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import {
  isStatutoryRuleKey,
  nepalReadiness,
  type StatutoryRuleStatus
} from "./compliance-domain.js";

type ComplianceDatabase = Pick<Pool, "query" | "connect">;

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function asyncRoute(handler: (request: Request, response: Response) => Promise<void>): RequestHandler {
  return (request, response, next) => { void handler(request, response).catch(next); };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function checksum(value: unknown) {
  const result = text(value)?.toLowerCase();
  return result && /^[a-f0-9]{64}$/.test(result) ? result : null;
}

function sourceUrl(value: unknown) {
  const result = text(value);
  if (!result) return null;
  try {
    return new URL(result).protocol === "https:" ? result : null;
  } catch {
    return null;
  }
}

function dateValue(value: unknown) {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function normalizeRule(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    legalEntityId: String(row.legal_entity_id),
    taxYearId: row.tax_year_id == null ? null : String(row.tax_year_id),
    jurisdictionCode: String(row.jurisdiction_code).trim(),
    ruleKey: String(row.rule_key),
    title: String(row.title),
    version: String(row.version),
    effectiveFrom: dateValue(row.effective_from),
    effectiveTo: row.effective_to == null ? null : dateValue(row.effective_to),
    calculationMethod: String(row.calculation_method),
    parameters: row.parameters,
    sourceUrl: String(row.source_url),
    sourceTitle: String(row.source_title),
    sourceReference: String(row.source_reference),
    sourcePublishedOn: row.source_published_on == null ? null : dateValue(row.source_published_on),
    sourceChecksum: String(row.source_checksum),
    status: String(row.status),
    createdByUserId: String(row.created_by_user_id),
    reviewedByUserId: row.reviewed_by_user_id == null ? null : String(row.reviewed_by_user_id),
    reviewedAt: row.reviewed_at ?? null,
    approvedByUserId: row.approved_by_user_id == null ? null : String(row.approved_by_user_id),
    approvedAt: row.approved_at ?? null
  };
}

function readRuleInput(value: unknown) {
  if (!isRecord(value)) return null;
  const legalEntityId = text(value.legalEntityId);
  const taxYearId = value.taxYearId == null || value.taxYearId === "" ? null : text(value.taxYearId);
  const jurisdictionCode = text(value.jurisdictionCode)?.toUpperCase();
  const ruleKey = value.ruleKey;
  const title = text(value.title);
  const version = text(value.version);
  const effectiveFrom = value.effectiveFrom;
  const effectiveTo = value.effectiveTo == null || value.effectiveTo === "" ? null : value.effectiveTo;
  const calculationMethod = value.calculationMethod;
  const parameters = value.parameters ?? {};
  const officialSourceUrl = sourceUrl(value.sourceUrl);
  const sourceTitle = text(value.sourceTitle);
  const sourceReference = text(value.sourceReference);
  const sourcePublishedOn = value.sourcePublishedOn == null || value.sourcePublishedOn === "" ? null : value.sourcePublishedOn;
  const sourceChecksum = checksum(value.sourceChecksum);
  if (
    !legalEntityId || !jurisdictionCode || !/^[A-Z]{2}$/.test(jurisdictionCode) || !isStatutoryRuleKey(ruleKey) ||
    !title || title.length > 160 || !version || !/^\d+\.\d+\.\d+$/.test(version) ||
    !validDate(effectiveFrom) || (effectiveTo !== null && (!validDate(effectiveTo) || effectiveTo < effectiveFrom)) ||
    !["parameterized_formula", "manual_verified_amount", "not_applicable"].includes(String(calculationMethod)) ||
    !isRecord(parameters) || !officialSourceUrl || !sourceTitle || sourceTitle.length > 240 ||
    !sourceReference || sourceReference.length > 240 ||
    (sourcePublishedOn !== null && !validDate(sourcePublishedOn)) || !sourceChecksum
  ) return null;
  return {
    legalEntityId, taxYearId, jurisdictionCode, ruleKey, title, version, effectiveFrom, effectiveTo,
    calculationMethod: String(calculationMethod), parameters, officialSourceUrl, sourceTitle,
    sourceReference, sourcePublishedOn, sourceChecksum
  };
}

async function transaction<T>(database: ComplianceDatabase, work: (client: PoolClient) => Promise<T>) {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

function requireRuleAuthor(request: Request) {
  if (!request.auth || !["owner", "admin", "finance"].includes(request.auth.role)) {
    throw new HttpError(403, "Payroll rule author permission required");
  }
  return request.auth;
}

function requireRuleApprover(request: Request) {
  if (!request.auth || !["owner", "admin", "approver"].includes(request.auth.role)) {
    throw new HttpError(403, "Independent payroll rule approval permission required");
  }
  return request.auth;
}

export function createComplianceRouter(database: ComplianceDatabase) {
  const router = Router();

  router.get("/compliance/tax-years", asyncRoute(async (_request, response) => {
    const result = await database.query(
      "SELECT * FROM payroll_tax_years ORDER BY jurisdiction_code, starts_on DESC"
    );
    response.json(result.rows.map(row => ({
      id: row.id,
      jurisdictionCode: String(row.jurisdiction_code).trim(),
      label: row.label,
      startsOn: dateValue(row.starts_on),
      endsOn: dateValue(row.ends_on),
      status: row.status,
      sourceUrl: row.source_url,
      sourceChecksum: row.source_checksum
    })));
  }));

  router.post("/compliance/tax-years", asyncRoute(async (request, response) => {
    const principal = requireRuleAuthor(request);
    const body = request.body;
    const jurisdictionCode = isRecord(body) ? text(body.jurisdictionCode)?.toUpperCase() : null;
    const label = isRecord(body) ? text(body.label) : null;
    const startsOn = isRecord(body) ? body.startsOn : null;
    const endsOn = isRecord(body) ? body.endsOn : null;
    const officialSourceUrl = isRecord(body) ? sourceUrl(body.sourceUrl) : null;
    const sourceChecksum = isRecord(body) ? checksum(body.sourceChecksum) : null;
    if (!jurisdictionCode || !/^[A-Z]{2}$/.test(jurisdictionCode) || !label || label.length > 80 ||
      !validDate(startsOn) || !validDate(endsOn) || endsOn < startsOn || !officialSourceUrl || !sourceChecksum) {
      throw new HttpError(400, "Provide a jurisdiction, label, valid date range, and checksum-verified official source");
    }
    const overlapping = await database.query(
      `SELECT id FROM payroll_tax_years
       WHERE jurisdiction_code = $1 AND starts_on <= $3 AND ends_on >= $2 AND status <> 'archived'`,
      [jurisdictionCode, startsOn, endsOn]
    );
    if (overlapping.rowCount) throw new HttpError(409, "Tax year overlaps an existing active tax year");
    const result = await database.query(
      `INSERT INTO payroll_tax_years (id, jurisdiction_code, label, starts_on, ends_on, source_url, source_checksum, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [`TAX-${randomUUID()}`, jurisdictionCode, label, startsOn, endsOn, officialSourceUrl, sourceChecksum, principal.userId]
    );
    response.status(201).json(result.rows[0]);
  }));

  router.get("/compliance/rules", asyncRoute(async (request, response) => {
    const legalEntityId = text(request.query.legalEntityId);
    if (!legalEntityId) throw new HttpError(400, "A legalEntityId is required");
    const result = await database.query(
      "SELECT * FROM statutory_rule_versions WHERE legal_entity_id = $1 ORDER BY rule_key, effective_from DESC, version DESC",
      [legalEntityId]
    );
    response.json(result.rows.map(normalizeRule));
  }));

  router.post("/compliance/rules", asyncRoute(async (request, response) => {
    const principal = requireRuleAuthor(request);
    const rule = readRuleInput(request.body);
    if (!rule) throw new HttpError(400, "Provide a complete effective-dated rule with a checksum-verified official source; formulas remain unapproved until independently approved");
    const entity = await database.query("SELECT id, country_code FROM legal_entities WHERE id = $1", [rule.legalEntityId]);
    if (!entity.rowCount) throw new HttpError(400, "Legal entity not found");
    if (String(entity.rows[0].country_code).trim() !== rule.jurisdictionCode) {
      throw new HttpError(400, "Rule jurisdiction must match the legal entity country");
    }
    const result = await database.query(
      `INSERT INTO statutory_rule_versions (
         id, legal_entity_id, tax_year_id, jurisdiction_code, rule_key, title, version,
         effective_from, effective_to, calculation_method, parameters, source_url, source_title,
         source_reference, source_published_on, source_checksum, created_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
       RETURNING *`,
      [
        `RULE-${randomUUID()}`, rule.legalEntityId, rule.taxYearId, rule.jurisdictionCode, rule.ruleKey,
        rule.title, rule.version, rule.effectiveFrom, rule.effectiveTo, rule.calculationMethod,
        JSON.stringify(rule.parameters), rule.officialSourceUrl, rule.sourceTitle, rule.sourceReference,
        rule.sourcePublishedOn, rule.sourceChecksum, principal.userId
      ]
    );
    response.status(201).json(normalizeRule(result.rows[0]));
  }));

  router.post("/compliance/rules/:id/review", asyncRoute(async (request, response) => {
    const principal = requireRuleAuthor(request);
    const rule = await transaction(database, async client => {
      const current = await client.query("SELECT * FROM statutory_rule_versions WHERE id = $1 FOR UPDATE", [request.params.id]);
      if (!current.rowCount) throw new HttpError(404, "Statutory rule version not found");
      if (current.rows[0].status !== "draft") throw new HttpError(409, "Only draft rule versions can be reviewed");
      if (current.rows[0].created_by_user_id === principal.userId) {
        throw new HttpError(403, "Rule author cannot review their own statutory rule version");
      }
      const updated = await client.query(
        "UPDATE statutory_rule_versions SET status = 'reviewed', reviewed_by_user_id = $1, reviewed_at = now() WHERE id = $2 RETURNING *",
        [principal.userId, request.params.id]
      );
      return updated.rows[0];
    });
    response.json(normalizeRule(rule));
  }));

  router.post("/compliance/rules/:id/approve", asyncRoute(async (request, response) => {
    const principal = requireRuleApprover(request);
    const rule = await transaction(database, async client => {
      const current = await client.query("SELECT * FROM statutory_rule_versions WHERE id = $1 FOR UPDATE", [request.params.id]);
      if (!current.rowCount) throw new HttpError(404, "Statutory rule version not found");
      if (current.rows[0].status !== "reviewed") throw new HttpError(409, "Only independently reviewed rule versions can be approved");
      if ([current.rows[0].created_by_user_id, current.rows[0].reviewed_by_user_id].includes(principal.userId)) {
        throw new HttpError(403, "Rule author and reviewer cannot approve the same statutory rule version");
      }
      const updated = await client.query(
        "UPDATE statutory_rule_versions SET status = 'approved', approved_by_user_id = $1, approved_at = now() WHERE id = $2 RETURNING *",
        [principal.userId, request.params.id]
      );
      return updated.rows[0];
    });
    response.json(normalizeRule(rule));
  }));

  router.get("/compliance/nepal/readiness", asyncRoute(async (request, response) => {
    const legalEntityId = text(request.query.legalEntityId);
    const effectiveDate = request.query.effectiveDate == null ? new Date().toISOString().slice(0, 10) : request.query.effectiveDate;
    if (!legalEntityId || !validDate(effectiveDate)) throw new HttpError(400, "Provide a legalEntityId and effectiveDate in YYYY-MM-DD format");
    const entity = await database.query("SELECT id, country_code FROM legal_entities WHERE id = $1", [legalEntityId]);
    if (!entity.rowCount) throw new HttpError(404, "Legal entity not found");
    if (String(entity.rows[0].country_code).trim() !== "NP") throw new HttpError(400, "Nepal readiness is only available for Nepal legal entities");
    const result = await database.query(
      `SELECT rule_key, status FROM statutory_rule_versions
       WHERE legal_entity_id = $1 AND effective_from <= $2::date
         AND (effective_to IS NULL OR effective_to >= $2::date)`,
      [legalEntityId, effectiveDate]
    );
    const readiness = nepalReadiness(result.rows.map(row => ({
      ruleKey: row.rule_key,
      status: row.status as StatutoryRuleStatus
    })).filter(row => isStatutoryRuleKey(row.ruleKey)));
    response.json({ legalEntityId, effectiveDate, ...readiness });
  }));

  return router;
}
