import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Pool, PoolClient } from "pg";
import { initializeDatabase, pool } from "./db.js";
import { createCurrencyRouter } from "./currency-routes.js";
import { isSupportedCurrencyCode } from "./currency-utils.js";
import { createBudgetRouter } from "./budget-routes.js";
import { createOrganizationRouter } from "./organization-routes.js";
import { createPayrollRouter } from "./payroll-routes.js";
import { createComplianceRouter } from "./compliance-routes.js";
import { createPaymentRouter } from "./payment-routes.js";
import { createCountryRouter } from "./country-routes.js";
import { createAccountingRouter } from "./accounting-routes.js";
import { createAccountingEngineRouter } from "./accounting-engine-routes.js";
import {
  authorizeBusinessRequest,
  createAuthRouter,
  createAuthenticationMiddleware
} from "./auth.js";
import { createTenantAwarePool } from "./security-context.js";
import type { RequestHandler } from "express";

const port = Number(process.env.PORT ?? 3001);
type ApiDatabase = Pick<Pool, "query" | "connect">;
type AppOptions = {
  authenticationMiddleware?: RequestHandler;
  ensureReady?: () => Promise<void>;
};

function normalizeOrigin(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(candidate).origin;
  } catch {
    return null;
  }
}

function resolveAllowedOrigins(): string[] {
  const configuredOrigins = process.env.CORS_ORIGIN?.split(",").map(origin => origin.trim()).filter(Boolean);
  const origins = new Set<string>(
    configuredOrigins?.length
      ? configuredOrigins
      : ["http://localhost:5173", "http://127.0.0.1:5173"]
  );
  if (process.env.FRONTEND_URL) {
    const origin = normalizeOrigin(process.env.FRONTEND_URL);
    if (origin) origins.add(origin);
  }
  for (const host of [
    process.env.VERCEL_URL,
    process.env.VERCEL_BRANCH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
  ]) {
    if (!host) continue;
    const origin = normalizeOrigin(host);
    if (origin) origins.add(origin);
  }
  return Array.from(origins);
}

function apiSecurityHeaders(_request: Request, response: Response, next: NextFunction) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  response.setHeader("Content-Security-Policy", "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  if (process.env.NODE_ENV === "production") {
    response.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
}

export function createApp(baseDatabase: ApiDatabase = pool, options: AppOptions = {}) {
  const app = express();
  if (process.env.VERCEL || process.env.TRUST_PROXY === "true") {
    app.set("trust proxy", 1);
  }
  const corsOrigins = resolveAllowedOrigins();
  const allowedOrigins = new Set(corsOrigins);
  const database = createTenantAwarePool(baseDatabase);
  app.use(apiSecurityHeaders);
  app.use(cors({
    origin(requestOrigin, callback) {
      callback(null, !requestOrigin || allowedOrigins.has(requestOrigin));
    },
    credentials: true,
    allowedHeaders: ["Content-Type", "X-CSRF-Token", "X-Workspace-Id", "Idempotency-Key"],
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
  }));
  app.use(express.json({ limit: "1mb" }));

  if (options.ensureReady) {
    const ensureReady = options.ensureReady;
    app.use((_req, _res, next) => {
      void ensureReady().then(() => next(), next);
    });
  }

  app.get("/api/health", async (_req, res, next) => {
    try {
      await baseDatabase.query("SELECT 1");
      res.json({ status: "ok", database: "connected" });
    } catch (error) {
      next(error);
    }
  });

  app.use("/api/auth", createAuthRouter(
    baseDatabase,
    database,
    allowedOrigins,
    process.env.FRONTEND_URL?.trim() || null
  ));
  app.use(
    "/api",
    options.authenticationMiddleware ?? createAuthenticationMiddleware(baseDatabase, allowedOrigins)
  );
  app.use("/api", authorizeBusinessRequest);
  app.use("/api", createCurrencyRouter(database));
  app.use("/api", createBudgetRouter(database));
  app.use("/api", createOrganizationRouter(database));
  app.use("/api", createComplianceRouter(database));
  app.use("/api", createPaymentRouter(database));
  app.use("/api", createCountryRouter(database));
  app.use("/api", createAccountingRouter(database));
  app.use("/api", createAccountingEngineRouter(database));
  app.use("/api", createPayrollRouter(database));

  app.get("/api/employees", async (_req, res, next) => {
    try {
      const result = await database.query(`
        SELECT e.*, le.name AS legal_entity_name, le.currency_code AS entity_currency_code,
               COALESCE(e.country_code, le.country_code) AS resolved_country_code,
               d.name AS department_name
        FROM employees e
        LEFT JOIN legal_entities le ON le.id = e.legal_entity_id
        LEFT JOIN departments d ON d.id = e.department_id
        ORDER BY e.id
      `);
      res.json(result.rows.map(normalizeEmployee));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/employees", async (req, res, next) => {
    try {
      const employee = readEmployee(req.body, true);
      if (!employee) {
        res.status(400).json({ message: "Invalid employee data" });
        return;
      }
      const created = await inTransaction(database, async client => {
        const organization = await resolveEmployeeOrganization(client, employee.legalEntityId, employee.salaryCurrency);
        const currencyCode = organization.currencyCode;
        const result = await client.query(
          `INSERT INTO employees (
             id, name, role, initials, salary, status, department, country_code,
             legal_entity_id, department_id, employment_status, salary_currency, start_date, end_date
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           RETURNING *`,
          [
            employee.id, employee.name, employee.role, employee.initials, employee.salary,
            employee.status, employee.department, employee.countryCode, employee.legalEntityId,
            employee.departmentId, employee.employmentStatus, currencyCode, employee.startDate, employee.endDate
          ]
        );
        await client.query(
          `INSERT INTO employee_compensation_components (
             id, employee_id, code, name, component_type, calculation_method, amount,
             currency_code, frequency, effective_from, status
           ) VALUES ($1, $2, 'BASE_SALARY', 'Base salary', 'earning', 'fixed', $3, $4, 'monthly', $5, 'reviewed')
           ON CONFLICT (employee_id, code, effective_from) DO NOTHING`,
           [`COMP-BASE-${employee.id}`, employee.id, employee.salary, currencyCode, employee.salaryEffectiveFrom]
        );
        return normalizeEmployee({
          ...result.rows[0],
          legal_entity_name: organization.legalEntityName,
          resolved_country_code: employee.countryCode ?? organization.countryCode,
          department_name: employee.department
        });
      });
      res.status(201).json(created);
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/employees/:id", async (req, res, next) => {
    try {
      const employee = readEmployee(req.body, false);
      if (!employee) {
        res.status(400).json({ message: "Invalid employee data" });
        return;
      }
      const updated = await inTransaction(database, async client => {
        const existing = await client.query(
          "SELECT salary, salary_currency FROM employees WHERE id = $1 FOR UPDATE",
          [req.params.id]
        );
        if (!existing.rowCount) return null;
        const organization = await resolveEmployeeOrganization(client, employee.legalEntityId, employee.salaryCurrency);
        const currencyCode = organization.currencyCode;
        const result = await client.query(
          `UPDATE employees
           SET name = $1, role = $2, initials = $3, salary = $4, status = $5, department = $6,
               country_code = $7, legal_entity_id = $8, department_id = $9,
               employment_status = $10, salary_currency = $11, start_date = $12, end_date = $13
           WHERE id = $14 RETURNING *`,
          [
            employee.name, employee.role, employee.initials, employee.salary, employee.status,
            employee.department, employee.countryCode, employee.legalEntityId, employee.departmentId,
            employee.employmentStatus, currencyCode, employee.startDate, employee.endDate, req.params.id
          ]
        );
        if (!result.rowCount) return null;
        const salaryChanged =
          String(existing.rows[0].salary) !== employee.salary ||
          String(existing.rows[0].salary_currency ?? "USD").trim() !== currencyCode;
        if (salaryChanged) {
          await saveBaseSalary(client, req.params.id, employee.salary, currencyCode, employee.salaryEffectiveFrom);
        }
        return normalizeEmployee({
          ...result.rows[0],
          legal_entity_name: organization.legalEntityName,
          resolved_country_code: employee.countryCode ?? organization.countryCode,
          department_name: employee.department
        });
      });
      if (!updated) {
        res.status(404).json({ message: "Employee not found" });
        return;
      }
      res.json(updated);
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/employees/:id", async (req, res, next) => {
    try {
      const result = await database.query("DELETE FROM employees WHERE id = $1", [req.params.id]);
      if (result.rowCount === 0) {
        res.status(404).json({ message: "Employee not found" });
        return;
      }
      res.json({ message: "Employee deleted" });
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/employees/:id/status", (_req, res) => {
    res.status(410).json({ message: "Employee payroll status is historical only. Use payroll periods and approvals instead." });
  });

  app.post("/api/payroll/run", (_req, res) => {
    res.status(410).json({ message: "This status-only demo action has been retired. Create a payroll period and submit it for approval." });
  });

  app.get("/api/expenses", async (_req, res, next) => {
    try {
      const result = await database.query(`
        SELECT e.id, e.title, e.category, e.date::text AS date, e.amount, e.currency_code, e.status,
               e.employee_id, emp.name AS employee_name, emp.legal_entity_id,
               le.name AS legal_entity_name, emp.department_id, d.name AS department_name,
               approval.action AS review_action, approval.reviewer_name,
               approval.comment AS review_comment, approval.created_at AS reviewed_at
        FROM expenses e
        LEFT JOIN employees emp ON emp.id = e.employee_id
        LEFT JOIN legal_entities le ON le.id = emp.legal_entity_id
        LEFT JOIN departments d ON d.id = emp.department_id
        LEFT JOIN expense_approvals approval ON approval.expense_id = e.id
        ORDER BY e.date DESC
      `);
      res.json(result.rows.map(normalizeExpense));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/expenses", async (req, res, next) => {
    try {
      const expense = readExpense(req.body, true);
      if (!expense || !expense.id) {
        res.status(400).json({ message: "Invalid expense data" });
        return;
      }
      const employeeId = req.auth?.role === "employee"
        ? req.auth.employeeId
        : expense.employeeId;
      if (req.auth?.role === "employee" && (!employeeId ||
        (expense.employeeId !== null && expense.employeeId !== employeeId))) {
        res.status(403).json({ message: "You can only submit expenses for your linked employee account" });
        return;
      }
      await database.query(
        `INSERT INTO expenses (id, title, category, date, amount, currency_code, status, employee_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [expense.id, expense.title, expense.category, expense.date, expense.amount, expense.currencyCode, expense.status, employeeId]
      );
      const saved = await getExpenseById(database, expense.id);
      res.status(201).json(saved);
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/expenses/:id/status", (_req, res) => {
    res.status(410).json({ message: "Expense decisions require a named reviewer. Use the expense decision endpoint." });
  });

  app.post("/api/expenses/:id/decision", async (req, res, next) => {
    try {
      const decision = req.body?.decision;
      const reviewerName = req.auth?.displayName;
      const comment = requiredText(req.body?.comment) ?? null;
      if ((decision !== "Approved" && decision !== "Rejected") || !reviewerName || (decision === "Rejected" && !comment)) {
        res.status(400).json({ message: "Choose approve or reject; rejections require a reason" });
        return;
      }
      const saved = await inTransaction(database, async client => {
        const existing = await client.query("SELECT id, status, employee_id FROM expenses WHERE id = $1 FOR UPDATE", [req.params.id]);
        if (!existing.rows[0]) throw Object.assign(new Error("Expense not found"), { status: 404 });
        if (existing.rows[0].status !== "Pending") {
          throw Object.assign(new Error("Only pending expenses can be reviewed"), { status: 409 });
        }
        if (req.auth?.employeeId && existing.rows[0].employee_id === req.auth.employeeId) {
          throw Object.assign(new Error("You cannot review your own expense"), { status: 403 });
        }
        await client.query("UPDATE expenses SET status = $1 WHERE id = $2", [decision, req.params.id]);
        await client.query(
          `INSERT INTO expense_approvals (id, expense_id, action, reviewer_name, comment, actor_id)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [`EXP-REV-${randomUUID()}`, req.params.id, decision.toLowerCase(), reviewerName, comment, req.auth?.userId ?? null]
        );
        return getExpenseById(client, req.params.id);
      });
      res.json(saved);
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/expenses/:id", async (req, res, next) => {
    try {
      const expense = readExpense(req.body, false);
      if (!expense) {
        res.status(400).json({ message: "Invalid expense data" });
        return;
      }
      const existing = await database.query("SELECT status FROM expenses WHERE id = $1", [req.params.id]);
      if (!existing.rowCount) {
        res.status(404).json({ message: "Expense not found" });
        return;
      }
      if (existing.rows[0].status !== "Pending") {
        res.status(409).json({ message: "Only pending expenses can be edited" });
        return;
      }
      if (req.auth?.role === "employee" && expense.employeeId !== null &&
        expense.employeeId !== req.auth.employeeId) {
        res.status(403).json({ message: "You can only edit expenses linked to your employee account" });
        return;
      }
      const employeeId = req.auth?.role === "employee" ? req.auth.employeeId : expense.employeeId;
      if (req.auth?.role === "employee" && !employeeId) {
        res.status(403).json({ message: "Your account is not linked to an employee record" });
        return;
      }
      const result = await database.query(
        `UPDATE expenses
         SET title = $1, category = $2, date = $3, amount = $4, currency_code = $5, employee_id = $6
         WHERE id = $7 AND status = 'Pending'
         RETURNING *`,
        [expense.title, expense.category, expense.date, expense.amount, expense.currencyCode, employeeId, req.params.id]
      );
      if (result.rowCount === 0) {
        res.status(409).json({ message: "Expense is no longer editable" });
        return;
      }
      const saved = await getExpenseById(database, req.params.id);
      res.json(saved);
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/expenses/:id", async (req, res, next) => {
    try {
      const result = await database.query("DELETE FROM expenses WHERE id = $1 AND status = 'Pending'", [req.params.id]);
      if (result.rowCount === 0) {
        const existing = await database.query("SELECT id FROM expenses WHERE id = $1", [req.params.id]);
        res.status(existing.rowCount ? 409 : 404).json({
          message: existing.rowCount ? "Only pending expenses can be deleted" : "Expense not found"
        });
        return;
      }
      res.json({ message: "Expense deleted" });
    } catch (error) {
      next(error);
    }
  });

  app.use((_req, res) => res.status(404).json({ message: "Route not found" }));

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      res.status(409).json({ message: "An item with this ID already exists" });
      return;
    }
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23503") {
      res.status(400).json({ message: "A related record does not exist or is still in use" });
      return;
    }
    if (typeof error === "object" && error !== null && "status" in error && typeof error.status === "number") {
      const status = error.status;
      if (status >= 400 && status < 500) {
        const message = "message" in error && typeof error.message === "string"
          ? error.message
          : status === 400 ? "Invalid JSON request body" : "Request could not be completed";
        res.status(status).json({ message });
        return;
      }
    }
    console.error(error);
    res.status(500).json({ message: "Internal server error" });
  });

  return app;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function dateValue(value: unknown) {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

async function inTransaction<T>(database: ApiDatabase, action: (client: PoolClient) => Promise<T>) {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const result = await action(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function resolveEmployeeOrganization(
  client: Pick<PoolClient, "query">,
  legalEntityId: string | null,
  requestedCurrency: string
) {
  if (!legalEntityId) {
    return { currencyCode: requestedCurrency, legalEntityName: null, countryCode: null };
  }
  const entity = await client.query("SELECT currency_code, name, country_code FROM legal_entities WHERE id = $1", [legalEntityId]);
  if (!entity.rowCount) throw Object.assign(new Error("Legal entity not found"), { status: 400 });
  return {
    currencyCode: String(entity.rows[0].currency_code).trim(),
    legalEntityName: String(entity.rows[0].name),
    countryCode: String(entity.rows[0].country_code).trim()
  };
}

async function saveBaseSalary(
  client: Pick<PoolClient, "query">,
  employeeId: string,
  salary: string,
  currencyCode: string,
  effectiveFrom: string
) {
  const current = await client.query(
    `SELECT id, effective_from
     FROM employee_compensation_components
     WHERE employee_id = $1 AND code = 'BASE_SALARY' AND effective_to IS NULL
     ORDER BY effective_from DESC
     LIMIT 1 FOR UPDATE`,
    [employeeId]
  );
  const currentRow = current.rows[0];
  if (currentRow && dateValue(currentRow.effective_from)! > effectiveFrom) {
    throw Object.assign(new Error("Salary changes must not predate the current compensation record"), { status: 400 });
  }
  if (currentRow && dateValue(currentRow.effective_from) === effectiveFrom) {
    await client.query(
      "UPDATE employee_compensation_components SET amount = $1, currency_code = $2 WHERE id = $3",
      [salary, currencyCode, currentRow.id]
    );
    return;
  }
  if (currentRow) {
    await client.query(
      "UPDATE employee_compensation_components SET effective_to = $1::date - 1 WHERE id = $2",
      [effectiveFrom, currentRow.id]
    );
  }
  await client.query(
    `INSERT INTO employee_compensation_components (
       id, employee_id, code, name, component_type, calculation_method, amount,
       currency_code, frequency, effective_from, status
     ) VALUES ($1, $2, 'BASE_SALARY', 'Base salary', 'earning', 'fixed', $3, $4, 'monthly', $5, 'reviewed')`,
    [`COMP-BASE-${employeeId}-${randomUUID()}`, employeeId, salary, currencyCode, effectiveFrom]
  );
}

function requiredText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readEmployee(value: unknown, includeId: boolean) {
  if (!isRecord(value)) return null;
  const id = includeId ? requiredText(value.id) : undefined;
  const name = requiredText(value.name);
  const role = requiredText(value.role);
  const initials = requiredText(value.initials);
  const department = requiredText(value.department);
  const status = includeId ? value.status ?? "Pending" : value.status;
  const rawCountryCode = value.countryCode == null || value.countryCode === "" ? null : requiredText(value.countryCode)?.toUpperCase();
  const rawLegalEntityId = value.legalEntityId == null || value.legalEntityId === "" ? null : requiredText(value.legalEntityId);
  const rawDepartmentId = value.departmentId == null || value.departmentId === "" ? null : requiredText(value.departmentId);
  const employmentStatus = value.employmentStatus ?? "active";
  const salaryCurrency = requiredText(value.salaryCurrency)?.toUpperCase() ?? "USD";
  const salaryRaw = typeof value.salary === "number" || typeof value.salary === "string" ? String(value.salary) : "";
  const salary = /^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(salaryRaw) ? salaryRaw : null;
  const startDate = value.startDate == null || value.startDate === "" ? null : value.startDate;
  const endDate = value.endDate == null || value.endDate === "" ? null : value.endDate;
  const salaryEffectiveFrom = value.salaryEffectiveFrom == null || value.salaryEffectiveFrom === ""
    ? new Date().toISOString().slice(0, 10)
    : value.salaryEffectiveFrom;
  if (
    (includeId && !id) || !name || !role || !initials || !department ||
    salary === null ||
    typeof status !== "string" || !["Paid", "Pending"].includes(status) ||
    (rawCountryCode !== null && (!rawCountryCode || !/^[A-Z]{2}$/.test(rawCountryCode))) ||
    (value.legalEntityId != null && value.legalEntityId !== "" && !rawLegalEntityId) ||
    (value.departmentId != null && value.departmentId !== "" && !rawDepartmentId) ||
    typeof employmentStatus !== "string" || !["active", "inactive"].includes(employmentStatus) ||
    !isSupportedCurrencyCode(salaryCurrency) ||
    (startDate !== null && !validDate(startDate)) ||
    (endDate !== null && !validDate(endDate)) ||
    (startDate !== null && endDate !== null && endDate < startDate) ||
    !validDate(salaryEffectiveFrom)
  ) return null;
  return {
    id,
    name,
    role,
    initials,
    salary,
    status,
    department,
    countryCode: rawCountryCode ?? null,
    legalEntityId: rawLegalEntityId ?? null,
    departmentId: rawDepartmentId ?? null,
    employmentStatus,
    salaryCurrency,
    startDate,
    endDate,
    salaryEffectiveFrom
  };
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function readExpense(value: unknown, includeId: boolean) {
  if (!isRecord(value)) return null;
  const id = includeId ? requiredText(value.id) : undefined;
  const title = requiredText(value.title);
  const category = requiredText(value.category);
  const status = "Pending";
  const rawEmployeeId = value.employeeId;
  const employeeId = rawEmployeeId == null || rawEmployeeId === "" ? null : requiredText(rawEmployeeId);
  const currencyCode = requiredText(value.currencyCode)?.toUpperCase() ?? "USD";
  const amountValue = typeof value.amount === "number" || typeof value.amount === "string"
    ? String(value.amount)
    : "";
  const amount = /^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(amountValue) ? amountValue : null;
  if (
    (includeId && !id) || !title || !category || !validDate(value.date) ||
    amount === null ||
    !isSupportedCurrencyCode(currencyCode) ||
    (rawEmployeeId != null && rawEmployeeId !== "" && !employeeId)
  ) return null;
  return { id, title, category, date: value.date, amount, currencyCode, status, employeeId: employeeId ?? null };
}

function normalizeEmployee(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    initials: row.initials,
    salary: String(row.salary),
    status: row.status,
    department: row.department_name ?? row.department,
    countryCode: row.resolved_country_code == null
      ? row.country_code == null ? null : String(row.country_code).trim()
      : String(row.resolved_country_code).trim(),
    legalEntityId: row.legal_entity_id ?? null,
    legalEntityName: row.legal_entity_name ?? null,
    departmentId: row.department_id ?? null,
    employmentStatus: row.employment_status ?? "active",
    salaryCurrency: row.salary_currency == null ? "USD" : String(row.salary_currency).trim(),
    startDate: dateValue(row.start_date),
    endDate: dateValue(row.end_date)
  };
}

function normalizeExpense(row: Record<string, unknown>) {
  const date = row.date instanceof Date ? row.date.toISOString().slice(0, 10) : String(row.date);
  return {
    ...row,
    date,
    amount: String(row.amount),
    currencyCode: row.currency_code == null ? "USD" : String(row.currency_code).trim(),
    legalEntityId: row.legal_entity_id ?? null,
    legalEntityName: row.legal_entity_name ?? null,
    departmentId: row.department_id ?? null,
    departmentName: row.department_name ?? null,
    review: row.review_action == null ? null : {
      action: row.review_action,
      reviewerName: row.reviewer_name,
      comment: row.review_comment ?? null,
      reviewedAt: row.reviewed_at
    },
    employeeId: row.employee_id ?? row.employeeId ?? null,
    employeeName: row.employee_name ?? row.employeeName ?? null
  };
}

async function getExpenseById(database: Pick<Pool, "query">, id: string) {
  const result = await database.query(`
    SELECT e.id, e.title, e.category, e.date::text AS date, e.amount, e.currency_code, e.status,
           e.employee_id, emp.name AS employee_name, emp.legal_entity_id,
           le.name AS legal_entity_name, emp.department_id, d.name AS department_name,
           approval.action AS review_action, approval.reviewer_name,
           approval.comment AS review_comment, approval.created_at AS reviewed_at
    FROM expenses e
    LEFT JOIN employees emp ON emp.id = e.employee_id
    LEFT JOIN legal_entities le ON le.id = emp.legal_entity_id
    LEFT JOIN departments d ON d.id = emp.department_id
    LEFT JOIN expense_approvals approval ON approval.expense_id = e.id
    WHERE e.id = $1
  `, [id]);
  return normalizeExpense(result.rows[0]);
}

let databaseReady: Promise<void> | null = null;
function ensureDatabaseInitialized(): Promise<void> {
  if (process.env.SKIP_STARTUP_MIGRATIONS === "true") {
    return Promise.resolve();
  }
  if (!databaseReady) {
    databaseReady = initializeDatabase().catch((error) => {
      databaseReady = null;
      throw error;
    });
  }
  return databaseReady;
}

const app = createApp(pool, { ensureReady: ensureDatabaseInitialized });
export default app;

const isEntryPoint = process.argv.slice(1).some(argument =>
  !argument.startsWith("-") && import.meta.url === pathToFileURL(resolve(argument)).href
);
if (isEntryPoint) {
  ensureDatabaseInitialized()
    .then(() => app.listen(port, () => console.log(`Payday API listening on http://localhost:${port}`)))
    .catch((error) => {
      console.error("Failed to initialize PostgreSQL:", error);
      process.exit(1);
    });
}

