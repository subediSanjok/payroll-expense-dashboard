import { createHash, randomUUID } from "node:crypto";
import { Router, type Request, type RequestHandler, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { Decimal } from "decimal.js";
import { isSupportedCurrencyCode } from "./currency-utils.js";
import {
  calculatePayroll,
  calculatePayrollAdjustment,
  calculateFinalSettlement,
  PayrollConfigurationError,
  type CompensationInput,
  type MoneyValue,
  type PayrollFrequency
} from "./payroll-domain.js";
import { approvedNepalRulesAt, type StatutoryRuleKey, type StatutoryRuleStatus } from "./compliance-domain.js";

type PayrollDatabase = Pick<Pool, "query" | "connect">;
type QueryExecutor = Pick<PoolClient, "query">;

const frequencies = ["monthly", "semi_monthly", "biweekly", "weekly", "custom"] as const;
const componentTypes = ["earning", "deduction", "employer_contribution"] as const;
const calculationMethods = ["fixed", "percentage"] as const;
const taxTreatments = ["taxable", "non_taxable", "exempt", "statutory_employee", "statutory_employer"] as const;
const payrollCategories = [
  "base_salary", "allowance", "overtime", "bonus", "deduction",
  "employer_contribution", "adjustment", "final_settlement"
] as const;

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function asyncRoute(handler: (request: Request, response: Response) => Promise<void>): RequestHandler {
  return (request, response, next) => {
    void handler(request, response).catch(next);
  };
}

function getRouteId(request: Request) {
  const value: unknown = request.params.id;
  if (typeof value !== "string" || !value.trim()) throw new HttpError(400, "A valid record ID is required");
  return value.trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function dateText(value: unknown) {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function id(prefix: string) {
  return `${prefix}-${randomUUID()}`;
}

function normalizePeriod(row: Record<string, unknown>) {
  return {
    id: row.id,
    legalEntityId: row.legal_entity_id,
    legalEntityName: row.legal_entity_name,
    countryCode: row.country_code == null ? null : String(row.country_code).trim(),
    currencyCode: row.currency_code == null ? null : String(row.currency_code).trim(),
    name: row.name,
    frequency: row.frequency,
    startDate: dateText(row.start_date),
    endDate: dateText(row.end_date),
    payDate: dateText(row.pay_date),
    status: row.status,
    createdBy: row.created_by,
    submittedAt: row.submitted_at,
    decisionAt: row.decision_at,
    rejectionReason: row.rejection_reason,
    createdAt: row.created_at
  };
}

function normalizeCompensation(row: Record<string, unknown>) {
  return {
    id: row.id,
    employeeId: row.employee_id,
    code: row.code,
    name: row.name,
    componentType: row.component_type,
    calculationMethod: row.calculation_method,
    amount: String(row.amount),
    percentageBasis: row.percentage_basis,
    currencyCode: String(row.currency_code).trim(),
    frequency: row.frequency,
    effectiveFrom: dateText(row.effective_from),
    effectiveTo: row.effective_to == null ? null : dateText(row.effective_to),
    isStatutory: row.is_statutory,
    jurisdictionCode: row.jurisdiction_code == null ? null : String(row.jurisdiction_code).trim(),
    sourceUrl: row.source_url,
    sourceVerifiedOn: row.source_verified_on == null ? null : dateText(row.source_verified_on),
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    status: row.status,
    taxTreatment: row.tax_treatment ?? "taxable",
    payrollCategory: row.payroll_category ?? "base_salary"
  };
}

function readCompensation(value: unknown) {
  if (!isRecord(value)) return null;
  const code = text(value.code)?.toUpperCase();
  const name = text(value.name);
  const componentType = value.componentType;
  const calculationMethod = value.calculationMethod;
  const amount = typeof value.amount === "number" || typeof value.amount === "string"
    ? String(value.amount)
    : "";
  const amountNumber = Number(amount);
  const percentageBasis = value.percentageBasis == null || value.percentageBasis === "" ? null : value.percentageBasis;
  const currencyCode = text(value.currencyCode)?.toUpperCase();
  const frequency = value.frequency;
  const effectiveFrom = value.effectiveFrom;
  const effectiveTo = value.effectiveTo == null || value.effectiveTo === "" ? null : value.effectiveTo;
  const isStatutory = value.isStatutory === true;
  const jurisdictionCode = text(value.jurisdictionCode)?.toUpperCase() ?? null;
  const sourceUrl = text(value.sourceUrl);
  const sourceVerifiedOn = value.sourceVerifiedOn == null || value.sourceVerifiedOn === "" ? null : value.sourceVerifiedOn;
  const taxTreatment = value.taxTreatment == null ? "taxable" : value.taxTreatment;
  const payrollCategory = value.payrollCategory == null ? "base_salary" : value.payrollCategory;

  if (
    !code || !/^[A-Z0-9_]{2,40}$/.test(code) || !name ||
    typeof componentType !== "string" || !componentTypes.includes(componentType as typeof componentTypes[number]) ||
    typeof calculationMethod !== "string" || !calculationMethods.includes(calculationMethod as typeof calculationMethods[number]) ||
    !/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(amount) || !Number.isFinite(amountNumber) ||
    (calculationMethod === "percentage" && (amountNumber > 100 || !["base_salary", "gross_earnings"].includes(String(percentageBasis)))) ||
    (calculationMethod === "fixed" && percentageBasis !== null) ||
    !currencyCode ||     !isSupportedCurrencyCode(currencyCode) ||
    typeof frequency !== "string" || !["monthly", "one_time"].includes(frequency) ||
    (calculationMethod === "percentage" && frequency !== "monthly") ||
    !validDate(effectiveFrom) ||
    (effectiveTo !== null && !validDate(effectiveTo)) ||
    (effectiveTo !== null && effectiveTo < effectiveFrom) ||
    (jurisdictionCode !== null && !/^[A-Z]{2}$/.test(jurisdictionCode)) ||
    (sourceVerifiedOn !== null && !validDate(sourceVerifiedOn)) ||
    !taxTreatments.includes(taxTreatment as typeof taxTreatments[number]) ||
    !payrollCategories.includes(payrollCategory as typeof payrollCategories[number])
  ) return null;

  if (sourceUrl) {
    try {
      const parsed = new URL(sourceUrl);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
      if (isStatutory && parsed.protocol !== "https:") return null;
    } catch {
      return null;
    }
  }

  return {
    code,
    name,
    componentType,
    calculationMethod,
    amount,
    percentageBasis,
    currencyCode,
    frequency,
    effectiveFrom,
    effectiveTo,
    isStatutory,
    jurisdictionCode,
    sourceUrl,
    sourceVerifiedOn,
    taxTreatment,
    payrollCategory
  };
}

function readPayrollPeriod(value: unknown) {
  if (!isRecord(value)) return null;
  const legalEntityId = text(value.legalEntityId);
  const frequency = value.frequency;
  const startDate = value.startDate;
  const endDate = value.endDate;
  const payDate = value.payDate;
  const name = text(value.name);
  if (
    !legalEntityId ||
    typeof frequency !== "string" || !frequencies.includes(frequency as PayrollFrequency) ||
    !validDate(startDate) || !validDate(endDate) || !validDate(payDate) ||
    endDate < startDate || payDate < endDate
  ) return null;
  return {
    legalEntityId,
    frequency,
    startDate,
    endDate,
    payDate,
    name: name ?? `${startDate} – ${endDate}`
  };
}

async function transaction<T>(database: PayrollDatabase, work: (client: PoolClient) => Promise<T>) {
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

async function readPeriod(database: QueryExecutor, periodId: string) {
  const result = await database.query(
    `SELECT p.*, le.name AS legal_entity_name, le.country_code, le.currency_code
     FROM payroll_periods p
     JOIN legal_entities le ON le.id = p.legal_entity_id
     WHERE p.id = $1`,
    [periodId]
  );
  if (!result.rows[0]) throw new HttpError(404, "Payroll period not found");
  return normalizePeriod(result.rows[0]);
}

async function readPeriodDetail(database: QueryExecutor, periodId: string) {
  const period = await readPeriod(database, periodId);
  const [itemsResult, approvalsResult] = await Promise.all([
    database.query(
      "SELECT * FROM payroll_items WHERE payroll_period_id = $1 ORDER BY employee_name",
      [periodId]
    ),
    database.query(
      "SELECT * FROM payroll_approvals WHERE payroll_period_id = $1 ORDER BY created_at, id",
      [periodId]
    )
  ]);
  const items = await Promise.all(itemsResult.rows.map(async (row: Record<string, unknown>) => {
    const components = await database.query(
      "SELECT * FROM payroll_item_components WHERE payroll_item_id = $1 ORDER BY component_type, name",
      [row.id]
    );
    return {
      id: row.id,
      employeeId: row.employee_id,
      employeeName: row.employee_name,
      countryCode: row.country_code == null ? null : String(row.country_code).trim(),
      currencyCode: String(row.currency_code).trim(),
      grossEarnings: String(row.gross_earnings),
      totalDeductions: String(row.total_deductions),
      employerContributions: String(row.employer_contributions),
      netAmount: String(row.net_amount),
      taxableEarnings: String(row.taxable_earnings ?? row.gross_earnings),
      nonTaxableEarnings: String(row.non_taxable_earnings ?? "0"),
      overtimeEarnings: String(row.overtime_earnings ?? "0"),
      bonusEarnings: String(row.bonus_earnings ?? "0"),
      components: components.rows.map((component: Record<string, unknown>) => ({
        id: component.id,
        code: component.code,
        name: component.name,
        componentType: component.component_type,
        configuredAmount: String(component.configured_amount),
        calculatedAmount: String(component.calculated_amount),
        currencyCode: String(component.currency_code).trim(),
        isStatutory: component.is_statutory,
        sourceUrl: component.source_url,
        sourceVerifiedOn: component.source_verified_on == null ? null : dateText(component.source_verified_on),
        reviewedBy: component.reviewed_by
      }))
    };
  }));
  const approvals = approvalsResult.rows.map((row: Record<string, unknown>) => ({
    id: row.id,
    action: row.action,
    actorName: row.actor_name,
    comment: row.comment,
    createdAt: row.created_at,
    identityVerified: row.actor_id != null
  }));
  return { ...period, items, approvals };
}

function normalizeCompensationRow(row: Record<string, unknown>): CompensationInput {
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    componentType: row.component_type as CompensationInput["componentType"],
    calculationMethod: row.calculation_method as CompensationInput["calculationMethod"],
    amount: String(row.amount),
    percentageBasis: row.percentage_basis as CompensationInput["percentageBasis"],
    currencyCode: String(row.currency_code).trim(),
    frequency: row.frequency as CompensationInput["frequency"],
    effectiveFrom: dateText(row.effective_from),
    effectiveTo: row.effective_to == null ? null : dateText(row.effective_to),
    isStatutory: Boolean(row.is_statutory),
    jurisdictionCode: row.jurisdiction_code == null ? null : String(row.jurisdiction_code).trim(),
    sourceUrl: row.source_url == null ? null : String(row.source_url),
    sourceVerifiedOn: row.source_verified_on == null ? null : dateText(row.source_verified_on),
    reviewedBy: row.reviewed_by == null ? null : String(row.reviewed_by),
    status: row.status as CompensationInput["status"],
    taxTreatment: (row.tax_treatment ?? "taxable") as CompensationInput["taxTreatment"],
    payrollCategory: (row.payroll_category ?? "base_salary") as CompensationInput["payrollCategory"]
  };
}

export function createPayrollRouter(database: PayrollDatabase) {
  const router = Router();

  router.get("/employees/:id/compensation-components", asyncRoute(async (request, response) => {
    const employeeId = getRouteId(request);
    const employee = await database.query("SELECT id FROM employees WHERE id = $1", [employeeId]);
    if (!employee.rowCount) throw new HttpError(404, "Employee not found");
    const result = await database.query(
      `SELECT * FROM employee_compensation_components
       WHERE employee_id = $1
       ORDER BY effective_from DESC, name`,
      [employeeId]
    );
    response.json(result.rows.map(normalizeCompensation));
  }));

  router.post("/employees/:id/compensation-components", asyncRoute(async (request, response) => {
    const component = readCompensation(request.body);
    const employeeId = getRouteId(request);
    if (!component) throw new HttpError(400, "Invalid compensation component");
    const employee = await database.query(
      "SELECT id, legal_entity_id FROM employees WHERE id = $1",
      [employeeId]
    );
    if (!employee.rowCount) throw new HttpError(404, "Employee not found");
    if (component.code === "BASE_SALARY") throw new HttpError(400, "Base salary is managed through the employee salary field");
    const status = component.isStatutory ? "draft" : "reviewed";
    const result = await database.query(
      `INSERT INTO employee_compensation_components (
         id, employee_id, code, name, component_type, calculation_method, amount,
         percentage_basis, currency_code, frequency, effective_from, effective_to,
           is_statutory, jurisdiction_code, source_url, source_verified_on, status,
           tax_treatment, payroll_category
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
       RETURNING *`,
      [
        id("COMP"), employeeId, component.code, component.name, component.componentType,
        component.calculationMethod, component.amount, component.percentageBasis, component.currencyCode,
        component.frequency, component.effectiveFrom, component.effectiveTo, component.isStatutory,
        component.jurisdictionCode, component.sourceUrl, component.sourceVerifiedOn, status,
        component.taxTreatment, component.payrollCategory
      ]
    );
    response.status(201).json(normalizeCompensation(result.rows[0]));
  }));

  router.put("/compensation-components/:id", asyncRoute(async (request, response) => {
    const component = readCompensation(request.body);
    const componentId = getRouteId(request);
    if (!component) throw new HttpError(400, "Invalid compensation component");
    const existing = await database.query("SELECT code FROM employee_compensation_components WHERE id = $1", [componentId]);
    if (!existing.rowCount) throw new HttpError(404, "Compensation component not found");
    if (existing.rows[0].code === "BASE_SALARY") throw new HttpError(400, "Base salary is managed through the employee salary field");
    const result = await database.query(
      `UPDATE employee_compensation_components
       SET code = $1, name = $2, component_type = $3, calculation_method = $4, amount = $5,
           percentage_basis = $6, currency_code = $7, frequency = $8, effective_from = $9,
           effective_to = $10, is_statutory = $11, jurisdiction_code = $12, source_url = $13,
           source_verified_on = $14, status = $15, reviewed_by = NULL, reviewed_at = NULL,
           tax_treatment = $16, payroll_category = $17
       WHERE id = $18 RETURNING *`,
      [
        component.code, component.name, component.componentType, component.calculationMethod,
        component.amount, component.percentageBasis, component.currencyCode, component.frequency,
        component.effectiveFrom, component.effectiveTo, component.isStatutory, component.jurisdictionCode,
        component.sourceUrl, component.sourceVerifiedOn, component.isStatutory ? "draft" : "reviewed",
        component.taxTreatment, component.payrollCategory, componentId
      ]
    );
    response.json(normalizeCompensation(result.rows[0]));
  }));

  router.post("/compensation-components/:id/review", asyncRoute(async (request, response) => {
    const reviewerName = request.auth?.displayName ?? null;
    const componentId = getRouteId(request);
    if (!reviewerName || !request.auth) throw new HttpError(401, "Authentication required");
    const result = await database.query(
      `UPDATE employee_compensation_components
       SET status = 'reviewed', reviewed_by = $1, reviewed_at = now()
       WHERE id = $2
         AND (NOT is_statutory OR (
           jurisdiction_code IS NOT NULL AND source_url IS NOT NULL AND source_verified_on IS NOT NULL
         ))
       RETURNING *`,
      [reviewerName, componentId]
    );
    if (!result.rowCount) {
      const existing = await database.query("SELECT id FROM employee_compensation_components WHERE id = $1", [componentId]);
      if (!existing.rowCount) throw new HttpError(404, "Compensation component not found");
      throw new HttpError(400, "Statutory components need a jurisdiction, official source URL, and verification date before review");
    }
    response.json(normalizeCompensation(result.rows[0]));
  }));

  router.delete("/compensation-components/:id", asyncRoute(async (request, response) => {
    const componentId = getRouteId(request);
    const result = await database.query(
      "DELETE FROM employee_compensation_components WHERE id = $1 AND code <> 'BASE_SALARY' RETURNING id",
      [componentId]
    );
    if (!result.rowCount) {
      const existing = await database.query("SELECT id FROM employee_compensation_components WHERE id = $1", [componentId]);
      if (!existing.rowCount) throw new HttpError(404, "Compensation component not found");
      throw new HttpError(400, "Base salary cannot be deleted");
    }
    response.json({ message: "Compensation component deleted" });
  }));

  router.get("/payroll/periods", asyncRoute(async (_request, response) => {
    const result = await database.query(
      `SELECT p.*, le.name AS legal_entity_name, le.country_code, le.currency_code
       FROM payroll_periods p
       JOIN legal_entities le ON le.id = p.legal_entity_id
       ORDER BY p.start_date DESC, p.created_at DESC`
    );
    response.json(result.rows.map(normalizePeriod));
  }));

  router.post("/payroll/periods", asyncRoute(async (request, response) => {
    const period = readPayrollPeriod(request.body);
    if (!period) {
      response.status(400).json({ message: "Provide a legal entity, valid payroll frequency, start/end dates, and a pay date on or after the period end" });
      return;
    }
    const result = await database.query(
      `INSERT INTO payroll_periods (
         id, legal_entity_id, name, frequency, start_date, end_date, pay_date, status,
         created_by, created_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft', $8, $9)
       RETURNING *`,
      [
        id("PER"), period.legalEntityId, period.name, period.frequency,
        period.startDate, period.endDate, period.payDate,
        request.auth?.displayName ?? null, request.auth?.userId ?? null
      ]
    );
    const created = await readPeriod(database, String(result.rows[0].id));
    response.status(201).json({ ...created, items: [], approvals: [] });
  }));

  router.get("/payroll/periods/:id", asyncRoute(async (request, response) => {
    response.json(await readPeriodDetail(database, getRouteId(request)));
  }));

  router.post("/payroll/periods/:id/prepare-batch", asyncRoute(async (request, response) => {
    if (!request.auth || !["owner", "admin", "finance"].includes(request.auth.role)) {
      throw new HttpError(403, "Payroll preparation permission required");
    }
    const actor = request.auth;
    const periodId = getRouteId(request);
    const batch = await transaction(database, async client => {
      const period = await client.query(
        `SELECT p.id, p.status, p.legal_entity_id, le.currency_code
         FROM payroll_periods p
         JOIN legal_entities le ON le.id = p.legal_entity_id
         WHERE p.id = $1 FOR UPDATE OF p`,
        [periodId]
      );
      if (!period.rowCount) throw new HttpError(404, "Payroll period not found");
      if (period.rows[0].status !== "approved") throw new HttpError(409, "Only approved payroll periods can be prepared for payment");
      const items = await client.query(
        "SELECT id, employee_id, net_amount FROM payroll_items WHERE payroll_period_id = $1 ORDER BY employee_name",
        [periodId]
      );
      if (!items.rowCount) throw new HttpError(409, "No payroll items exist for this period");
      let total = new Decimal(0);
      const canonicalItems = items.rows.map(row => {
        total = total.plus(new Decimal(String(row.net_amount)));
        return `${row.id}:${row.employee_id ?? ""}:${String(row.net_amount)}`;
      }).join("|");
      const contentHash = createHash("sha256").update(`${periodId}|${canonicalItems}`).digest("hex");
      const existing = await client.query(
        "SELECT id, status FROM payroll_batches WHERE payroll_period_id = $1",
        [periodId]
      );
      if (existing.rowCount) throw new HttpError(409, "A payroll batch already exists for this period");
      const result = await client.query(
        `INSERT INTO payroll_batches (
           id, payroll_period_id, legal_entity_id, status, content_hash,
           total_amount, currency_code, prepared_by_user_id, prepared_at
         ) VALUES ($1,$2,$3,'prepared',$4,$5,$6,$7,now())
         RETURNING *`,
        [
          id("PBATCH"), periodId, period.rows[0].legal_entity_id, contentHash,
          total.toFixed(4), String(period.rows[0].currency_code).trim(), actor.userId
        ]
      );
      await client.query(
        `INSERT INTO payroll_batch_status_history (
           id, payroll_batch_id, from_status, to_status, actor_user_id, comment
         ) VALUES ($1,$2,'draft','prepared',$3,'Payroll batch prepared')`,
        [id("PBH"), result.rows[0].id, actor.userId]
      );
      return result.rows[0];
    });
    response.status(201).json(batch);
  }));

  router.post("/payroll/batches/:id/lock", asyncRoute(async (request, response) => {
    if (!request.auth || !["owner", "admin", "finance"].includes(request.auth.role)) {
      throw new HttpError(403, "Payroll batch lock permission required");
    }
    const actor = request.auth;
    const batch = await transaction(database, async client => {
      const current = await client.query(
        "SELECT * FROM payroll_batches WHERE id = $1 FOR UPDATE",
        [getRouteId(request)]
      );
      if (!current.rowCount) throw new HttpError(404, "Payroll batch not found");
      if (current.rows[0].status !== "prepared") throw new HttpError(409, "Only prepared batches can be locked");
      const result = await client.query(
        "UPDATE payroll_batches SET status = 'locked', locked_at = now(), updated_at = now() WHERE id = $1 RETURNING *",
        [getRouteId(request)]
      );
      await client.query(
        `INSERT INTO payroll_batch_status_history (
           id, payroll_batch_id, from_status, to_status, actor_user_id, comment
         ) VALUES ($1,$2,'prepared','locked',$3,'Payroll batch locked')`,
        [id("PBH"), getRouteId(request), actor.userId]
      );
      return result.rows[0];
    });
    response.json(batch);
  }));

  router.post("/payroll/batches/:id/submit", asyncRoute(async (request, response) => {
    if (!request.auth || !["owner", "admin", "finance"].includes(request.auth.role)) {
      throw new HttpError(403, "Payroll batch submission permission required");
    }
    const actor = request.auth;
    const batch = await transaction(database, async client => {
      const current = await client.query(
        "SELECT * FROM payroll_batches WHERE id = $1 FOR UPDATE",
        [getRouteId(request)]
      );
      if (!current.rowCount) throw new HttpError(404, "Payroll batch not found");
      if (current.rows[0].status !== "locked") throw new HttpError(409, "Only locked batches can be submitted");
      const result = await client.query(
        `UPDATE payroll_batches
         SET status = 'pending_approval', submitted_by_user_id = $1, submitted_at = now(), updated_at = now()
         WHERE id = $2 RETURNING *`,
        [actor.userId, getRouteId(request)]
      );
      await client.query(
        `INSERT INTO payroll_batch_status_history (
           id, payroll_batch_id, from_status, to_status, actor_user_id, comment
         ) VALUES ($1,$2,'locked','pending_approval',$3,'Payroll batch submitted for approval')`,
        [id("PBH"), getRouteId(request), actor.userId]
      );
      return result.rows[0];
    });
    response.json(batch);
  }));

  router.post("/payroll/batches/:id/approve", asyncRoute(async (request, response) => {
    if (!request.auth || !["owner", "admin", "approver"].includes(request.auth.role)) {
      throw new HttpError(403, "Independent payroll batch approval permission required");
    }
    const actor = request.auth;
    const batch = await transaction(database, async client => {
      const current = await client.query(
        "SELECT * FROM payroll_batches WHERE id = $1 FOR UPDATE",
        [getRouteId(request)]
      );
      if (!current.rowCount) throw new HttpError(404, "Payroll batch not found");
      if (current.rows[0].status !== "pending_approval") throw new HttpError(409, "Only pending batches can be approved");
      if (current.rows[0].prepared_by_user_id === actor.userId ||
        current.rows[0].submitted_by_user_id === actor.userId) {
        throw new HttpError(403, "Payroll preparers and submitters cannot approve their own batch");
      }
      const result = await client.query(
        `UPDATE payroll_batches
         SET status = 'approved', approver_user_id = $1, approved_at = now(), updated_at = now()
         WHERE id = $2 RETURNING *`,
        [actor.userId, getRouteId(request)]
      );
      await client.query(
        `INSERT INTO payroll_batch_status_history (
           id, payroll_batch_id, from_status, to_status, actor_user_id, comment
         ) VALUES ($1,$2,'pending_approval','approved',$3,$4)`,
        [id("PBH"), getRouteId(request), actor.userId, text(request.body?.comment) ?? null]
      );
      return result.rows[0];
    });
    response.json(batch);
  }));

  router.post("/payroll/batches/:id/reject", asyncRoute(async (request, response) => {
    if (!request.auth || !["owner", "admin", "approver"].includes(request.auth.role)) {
      throw new HttpError(403, "Independent payroll batch rejection permission required");
    }
    const actor = request.auth;
    const reason = isRecord(request.body) ? text(request.body.reason) : null;
    if (!reason) throw new HttpError(400, "A rejection reason is required");
    const batch = await transaction(database, async client => {
      const current = await client.query(
        "SELECT * FROM payroll_batches WHERE id = $1 FOR UPDATE",
        [getRouteId(request)]
      );
      if (!current.rowCount) throw new HttpError(404, "Payroll batch not found");
      if (current.rows[0].status !== "pending_approval") throw new HttpError(409, "Only pending batches can be rejected");
      if (current.rows[0].prepared_by_user_id === actor.userId ||
        current.rows[0].submitted_by_user_id === actor.userId) {
        throw new HttpError(403, "Payroll preparers and submitters cannot reject their own batch");
      }
      const result = await client.query(
        `UPDATE payroll_batches
         SET status = 'rejected', approver_user_id = $1, rejected_at = now(),
             rejection_reason = $2, updated_at = now()
         WHERE id = $3 RETURNING *`,
        [actor.userId, reason, getRouteId(request)]
      );
      await client.query(
        `INSERT INTO payroll_batch_status_history (
           id, payroll_batch_id, from_status, to_status, actor_user_id, comment
         ) VALUES ($1,$2,'pending_approval','rejected',$3,$4)`,
        [id("PBH"), getRouteId(request), actor.userId, reason]
      );
      return result.rows[0];
    });
    response.json(batch);
  }));

  router.post("/payroll/batches/:id/payment-ledger", asyncRoute(async (request, response) => {
    if (!request.auth || !["owner", "admin", "finance"].includes(request.auth.role)) {
      throw new HttpError(403, "Payment ledger creation permission required");
    }
    const actor = request.auth;
    const ledger = await transaction(database, async client => {
      const batch = await client.query(
        "SELECT * FROM payroll_batches WHERE id = $1 FOR UPDATE",
        [getRouteId(request)]
      );
      if (!batch.rowCount) throw new HttpError(404, "Payroll batch not found");
      if (batch.rows[0].status !== "approved") throw new HttpError(409, "Only approved batches can create a payment ledger");
      const items = await client.query(
        "SELECT id, employee_id, net_amount, currency_code FROM payroll_items WHERE payroll_period_id = $1",
        [batch.rows[0].payroll_period_id]
      );
      const created: Record<string, unknown>[] = [];
      for (const item of items.rows as Record<string, unknown>[]) {
        const employeeId = item.employee_id == null ? null : String(item.employee_id);
        if (!employeeId) throw new HttpError(409, "Every payment ledger item requires an employee");
        const bank = await client.query(
          "SELECT id, verification_status FROM employee_bank_accounts WHERE employee_id = $1 AND verification_status = 'verified' ORDER BY created_at DESC LIMIT 1",
          [employeeId]
        );
        if (!bank.rowCount) throw new HttpError(409, `Verified bank details are required for employee ${employeeId}`);
        const amount = String(item.net_amount);
        const currency = String(item.currency_code).trim();
        const fingerprint = createHash("sha256")
          .update(`${batch.rows[0].id}|${item.id}|${employeeId}|${amount}|${currency}`)
          .digest("hex");
        const duplicate = await client.query(
          "SELECT id FROM payroll_payment_ledger WHERE duplicate_fingerprint = $1",
          [fingerprint]
        );
        if (duplicate.rowCount) throw new HttpError(409, "Duplicate payroll payment prevented");
        const result = await client.query(
          `INSERT INTO payroll_payment_ledger (
             id, payroll_batch_id, payroll_item_id, employee_id, bank_account_id,
             amount, currency_code, duplicate_fingerprint, status
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'created')
           RETURNING *`,
          [
            id("PAY"), getRouteId(request), item.id, employeeId, bank.rows[0].id,
            amount, currency, fingerprint
          ]
        );
        await client.query(
          `INSERT INTO payroll_payment_status_history (
             id, payment_ledger_id, from_status, to_status, actor_user_id
           ) VALUES ($1,$2,NULL,'created',$3)`,
          [id("PAYH"), result.rows[0].id, actor.userId]
        );
        created.push(result.rows[0]);
      }
      return created;
    });
    response.status(201).json(ledger);
  }));

  router.post("/payroll/periods/:id/adjustments", asyncRoute(async (request, response) => {
    if (!isRecord(request.body)) throw new HttpError(400, "Invalid payroll adjustment");
    const periodId = getRouteId(request);
    const employeeId = text(request.body.employeeId);
    const code = text(request.body.code)?.toUpperCase();
    const name = text(request.body.name);
    const adjustmentType = request.body.adjustmentType;
    const amount = typeof request.body.amount === "number" || typeof request.body.amount === "string"
      ? String(request.body.amount) : "";
    const reason = text(request.body.reason);
    const effectiveDate = request.body.effectiveDate;
    if (!employeeId || !code || !/^[A-Z0-9_]{2,80}$/.test(code) || !name ||
      !["earning", "deduction"].includes(String(adjustmentType)) ||
      !/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(amount) ||
      !reason || !validDate(effectiveDate)) {
      throw new HttpError(400, "Provide employee, code, name, adjustment type, decimal amount, reason, and effective date");
    }
    const adjustment = await transaction(database, async client => {
      const period = await client.query(
        "SELECT id, legal_entity_id, status FROM payroll_periods WHERE id = $1 FOR UPDATE",
        [periodId]
      );
      if (!period.rowCount) throw new HttpError(404, "Payroll period not found");
      if (period.rows[0].status !== "draft") throw new HttpError(409, "Approved or submitted payroll periods cannot be adjusted");
      const employee = await client.query(
        "SELECT id, legal_entity_id FROM employees WHERE id = $1",
        [employeeId]
      );
      if (!employee.rowCount || employee.rows[0].legal_entity_id !== period.rows[0].legal_entity_id) {
        throw new HttpError(400, "Employee does not belong to the payroll period legal entity");
      }
      if (!request.auth) throw new HttpError(401, "Authentication required");
      const result = await client.query(
        `INSERT INTO payroll_adjustments (
           id, payroll_period_id, employee_id, legal_entity_id, code, name,
           adjustment_type, amount, reason, effective_date, created_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING *`,
        [
          id("ADJ"), periodId, employeeId, period.rows[0].legal_entity_id,
          code, name, adjustmentType, amount, reason, effectiveDate, request.auth.userId
        ]
      );
      return result.rows[0];
    });
    response.status(201).json(adjustment);
  }));

  router.post("/payroll/periods/:id/final-settlements", asyncRoute(async (request, response) => {
    if (!isRecord(request.body)) throw new HttpError(400, "Invalid final settlement");
    const periodId = getRouteId(request);
    const employeeId = text(request.body.employeeId);
    const separationDate = request.body.separationDate;
    const reason = text(request.body.reason);
    const decimalFields = [
      "unusedLeaveAmount", "noticePayAmount", "gratuityAmount",
      "providentFundAmount", "deductionsAmount"
    ] as const;
    const values: Record<string, string> = {};
    for (const field of decimalFields) {
      const value = typeof request.body[field] === "number" || typeof request.body[field] === "string"
        ? String(request.body[field]) : "";
      if (!/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(value)) {
        throw new HttpError(400, "Settlement amounts must be non-negative decimal values");
      }
      values[field] = value;
    }
    if (!employeeId || !reason || !validDate(separationDate)) {
      throw new HttpError(400, "Provide employee, separation date, and reason");
    }
    const settlement = await transaction(database, async client => {
      const period = await client.query(
        "SELECT id, legal_entity_id, currency_code, status FROM payroll_periods p JOIN legal_entities le ON le.id = p.legal_entity_id WHERE p.id = $1 FOR UPDATE OF p",
        [periodId]
      );
      if (!period.rowCount) throw new HttpError(404, "Payroll period not found");
      if (period.rows[0].status !== "draft") throw new HttpError(409, "Approved or submitted payroll periods cannot add settlements");
      const employee = await client.query(
        "SELECT id, legal_entity_id FROM employees WHERE id = $1",
        [employeeId]
      );
      if (!employee.rowCount || employee.rows[0].legal_entity_id !== period.rows[0].legal_entity_id) {
        throw new HttpError(400, "Employee does not belong to the payroll period legal entity");
      }
      if (!request.auth) throw new HttpError(401, "Authentication required");
      const calculated = calculateFinalSettlement({
        unusedLeaveAmount: values.unusedLeaveAmount!,
        noticePayAmount: values.noticePayAmount!,
        gratuityAmount: values.gratuityAmount!,
        providentFundAmount: values.providentFundAmount!,
        deductionsAmount: values.deductionsAmount!
      }, String(period.rows[0].currency_code).trim());
      const result = await client.query(
        `INSERT INTO payroll_final_settlements (
           id, payroll_period_id, employee_id, legal_entity_id, separation_date, reason,
           unused_leave_amount, notice_pay_amount, gratuity_amount, provident_fund_amount,
           deductions_amount, net_settlement_amount, created_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING *`,
        [
          id("SETTLE"), periodId, employeeId, period.rows[0].legal_entity_id,
          separationDate, reason, values.unusedLeaveAmount, values.noticePayAmount,
          values.gratuityAmount, values.providentFundAmount, values.deductionsAmount,
          calculated.net, request.auth.userId
        ]
      );
      return result.rows[0];
    });
    response.status(201).json(settlement);
  }));

  router.post("/payroll/periods/:id/calculate", asyncRoute(async (request, response) => {
    const periodId = getRouteId(request);
    try {
      const detail = await transaction(database, async client => {
        const periodResult = await client.query(
          `SELECT p.*, le.name AS legal_entity_name, le.country_code, le.currency_code
           FROM payroll_periods p
           JOIN legal_entities le ON le.id = p.legal_entity_id
           WHERE p.id = $1 FOR UPDATE OF p`,
          [periodId]
        );
        if (!periodResult.rows[0]) throw new HttpError(404, "Payroll period not found");
        const period = normalizePeriod(periodResult.rows[0]);
        if (period.status !== "draft") throw new HttpError(409, "Only draft payroll periods can be recalculated");
        if (period.countryCode === "NP") {
          const ruleResult = await client.query(
            `SELECT rule_key, status FROM statutory_rule_versions
             WHERE legal_entity_id = $1
               AND effective_from <= $2::date
               AND (effective_to IS NULL OR effective_to >= $2::date)
               AND status = 'approved'`,
            [period.legalEntityId, period.startDate]
          );
          const approvedRules = ruleResult.rows.map(row => ({
            ruleKey: row.rule_key as StatutoryRuleKey,
            status: row.status as StatutoryRuleStatus
          }));
          if (!approvedNepalRulesAt(approvedRules)) {
            throw new HttpError(409, "Nepal payroll calculation is blocked until all required statutory rules are independently approved and effective.");
          }
        }
        const employeesResult = await client.query(
          `SELECT e.id AS employee_id, e.name AS employee_name, e.salary,
                  COALESCE(e.country_code, le.country_code) AS employee_country_code,
                  le.currency_code,
                  c.id AS component_id, c.code, c.name AS component_name,
                  c.component_type, c.calculation_method, c.amount,
                  c.percentage_basis, c.currency_code AS component_currency,
                  c.frequency AS component_frequency, c.effective_from, c.effective_to,
                  c.is_statutory, c.jurisdiction_code, c.source_url, c.source_verified_on,
                  c.reviewed_by, c.status AS component_status,
                  c.tax_treatment, c.payroll_category
           FROM employees e
           JOIN legal_entities le ON le.id = e.legal_entity_id
           LEFT JOIN employee_compensation_components c
             ON c.employee_id = e.id
             AND c.effective_from <= $3
             AND (c.effective_to IS NULL OR c.effective_to >= $2)
           WHERE e.legal_entity_id = $1
             AND e.employment_status = 'active'
             AND (e.start_date IS NULL OR e.start_date <= $3)
             AND (e.end_date IS NULL OR e.end_date >= $2)
           ORDER BY e.id, c.effective_from, c.code`,
          [period.legalEntityId, period.startDate, period.endDate]
        );
        const employeeMap = new Map<string, {
          name: string;
          salary: MoneyValue;
          countryCode: string | null;
          currencyCode: string;
          components: CompensationInput[];
        }>();
        for (const row of employeesResult.rows as Record<string, unknown>[]) {
          const employeeId = String(row.employee_id);
          let employee = employeeMap.get(employeeId);
          if (!employee) {
            employee = {
              name: String(row.employee_name),
              salary: String(row.salary),
              countryCode: row.employee_country_code == null ? null : String(row.employee_country_code).trim(),
              currencyCode: String(row.currency_code).trim(),
              components: []
            };
            employeeMap.set(employeeId, employee);
          }
          if (row.component_id != null) {
            employee.components.push(normalizeCompensationRow({
              id: row.component_id,
              employee_id: employeeId,
              code: row.code,
              name: row.component_name,
              component_type: row.component_type,
              calculation_method: row.calculation_method,
              amount: row.amount,
              percentage_basis: row.percentage_basis,
              currency_code: row.component_currency,
              frequency: row.component_frequency,
              effective_from: row.effective_from,
              effective_to: row.effective_to,
              is_statutory: row.is_statutory,
              jurisdiction_code: row.jurisdiction_code,
              source_url: row.source_url,
              source_verified_on: row.source_verified_on,
              reviewed_by: row.reviewed_by,
              status: row.component_status,
              tax_treatment: row.tax_treatment,
              payroll_category: row.payroll_category
            }));
          }
        }
        if (!employeeMap.size) throw new HttpError(409, "No active employees are assigned to this legal entity");

        await client.query("DELETE FROM payroll_items WHERE payroll_period_id = $1", [periodId]);
        for (const [employeeId, employee] of employeeMap) {
          const calculation = calculatePayroll(
            employee.components,
            employee.salary,
            employee.currencyCode,
            { startDate: period.startDate, endDate: period.endDate, frequency: period.frequency as PayrollFrequency }
          );
          const adjustmentResult = await client.query(
            `SELECT adjustment_type, amount FROM payroll_adjustments
             WHERE payroll_period_id = $1 AND employee_id = $2 AND status = 'approved'`,
            [periodId, employeeId]
          );
          const adjustment = calculatePayrollAdjustment(
            adjustmentResult.rows.map(row => ({
              adjustmentType: row.adjustment_type as "earning" | "deduction",
              amount: String(row.amount)
            })),
            employee.currencyCode
          );
          const settlementResult = await client.query(
            `SELECT unused_leave_amount, notice_pay_amount, gratuity_amount,
                    provident_fund_amount, deductions_amount
             FROM payroll_final_settlements
             WHERE payroll_period_id = $1 AND employee_id = $2 AND status = 'approved'`,
            [periodId, employeeId]
          );
          let settlementGross = "0";
          let settlementDeductions = "0";
          if (settlementResult.rows[0]) {
            const row = settlementResult.rows[0];
            const settlement = calculateFinalSettlement({
              unusedLeaveAmount: String(row.unused_leave_amount),
              noticePayAmount: String(row.notice_pay_amount),
              gratuityAmount: String(row.gratuity_amount),
              providentFundAmount: String(row.provident_fund_amount),
              deductionsAmount: String(row.deductions_amount)
            }, employee.currencyCode);
            settlementGross = settlement.gross;
            settlementDeductions = settlement.deductions;
          }
          Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
          const grossWithAdjustments = new Decimal(calculation.grossEarnings)
            .plus(adjustment.earnings).plus(settlementGross);
          const deductionsWithAdjustments = new Decimal(calculation.totalDeductions)
            .plus(adjustment.deductions).plus(settlementDeductions);
          const netWithAdjustments = grossWithAdjustments.minus(deductionsWithAdjustments);
          if (netWithAdjustments.isNegative()) {
            throw new HttpError(409, "Payroll adjustments and settlement deductions exceed gross earnings");
          }
          const itemResult = await client.query(
            `INSERT INTO payroll_items (
               id, payroll_period_id, employee_id, employee_name, country_code, currency_code,
               gross_earnings, total_deductions, employer_contributions, net_amount,
               taxable_earnings, non_taxable_earnings, overtime_earnings, bonus_earnings,
               adjustment_amount, final_settlement_amount
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
             RETURNING id`,
            [
              id("ITEM"), periodId, employeeId, employee.name, employee.countryCode,
              employee.currencyCode, grossWithAdjustments.toFixed(2),
              deductionsWithAdjustments.toFixed(2), calculation.employerContributions,
              netWithAdjustments.toFixed(2),
              calculation.taxableEarnings, calculation.nonTaxableEarnings,
              calculation.overtimeEarnings, calculation.bonusEarnings,
              adjustment.net, settlementGross
            ]
          );
          const itemId = String(itemResult.rows[0].id);
          for (const component of calculation.components) {
            await client.query(
              `INSERT INTO payroll_item_components (
                 id, payroll_item_id, source_component_id, code, name, component_type,
                 calculation_method, configured_amount, calculated_amount, currency_code,
                 is_statutory, jurisdiction_code, source_url, source_verified_on, reviewed_by
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
              [
                id("LINE"), itemId, component.id, component.code, component.name,
                component.componentType, component.calculationMethod, component.amount,
                component.calculatedAmount, component.currencyCode, component.isStatutory,
                component.jurisdictionCode, component.sourceUrl, component.sourceVerifiedOn,
                component.reviewedBy
              ]
            );
          }
        }
        return readPeriodDetail(client, periodId);
      });
      response.json(detail);
    } catch (error) {
      if (error instanceof PayrollConfigurationError) throw new HttpError(409, error.message);
      throw error;
    }
  }));

  router.post("/payroll/periods/:id/submit", asyncRoute(async (request, response) => {
    const periodId = getRouteId(request);
    const actorName = request.auth?.displayName;
    const actorId = request.auth?.userId;
    const comment = isRecord(request.body) ? text(request.body.comment) : null;
    if (!actorName || !actorId) throw new HttpError(401, "Authentication required");
    const detail = await transaction(database, async client => {
      const periodResult = await client.query(
        "SELECT id, status FROM payroll_periods WHERE id = $1 FOR UPDATE",
        [periodId]
      );
      if (!periodResult.rows[0]) throw new HttpError(404, "Payroll period not found");
      if (periodResult.rows[0].status !== "draft") throw new HttpError(409, "Only draft payroll periods can be submitted");
      const items = await client.query("SELECT count(*)::int AS count FROM payroll_items WHERE payroll_period_id = $1", [periodId]);
      if (Number(items.rows[0].count) === 0) throw new HttpError(409, "Calculate payroll before submitting it for approval");
      await client.query(
        "UPDATE payroll_periods SET status = 'pending_approval', submitted_at = now() WHERE id = $1",
        [periodId]
      );
      await client.query(
        `INSERT INTO payroll_approvals (id, payroll_period_id, action, actor_name, comment, actor_id)
         VALUES ($1, $2, 'submitted', $3, $4, $5)`,
        [id("APR"), periodId, actorName, comment, actorId]
      );
      return readPeriodDetail(client, periodId);
    });
    response.json(detail);
  }));

  router.post("/payroll/periods/:id/approve", asyncRoute(async (request, response) => {
    const periodId = getRouteId(request);
    await decidePeriod(database, periodId, request.body, "approved", request.auth);
    response.json(await readPeriodDetail(database, periodId));
  }));

  router.post("/payroll/periods/:id/reject", asyncRoute(async (request, response) => {
    const periodId = getRouteId(request);
    await decidePeriod(database, periodId, request.body, "rejected", request.auth);
    response.json(await readPeriodDetail(database, periodId));
  }));

  router.get("/payroll/history", asyncRoute(async (_request, response) => {
    const result = await database.query(
      `SELECT p.*, le.name AS legal_entity_name, le.country_code, le.currency_code,
              count(i.id)::int AS employee_count,
              COALESCE(sum(i.gross_earnings), 0)::numeric AS gross_total,
              COALESCE(sum(i.total_deductions), 0)::numeric AS deductions_total,
              COALESCE(sum(i.net_amount), 0)::numeric AS net_total
       FROM payroll_periods p
       JOIN legal_entities le ON le.id = p.legal_entity_id
       LEFT JOIN payroll_items i ON i.payroll_period_id = p.id
       WHERE p.status IN ('approved', 'rejected')
       GROUP BY p.id, le.name, le.country_code, le.currency_code
       ORDER BY p.start_date DESC, p.created_at DESC`
    );
    response.json(result.rows.map(row => ({
      ...normalizePeriod(row),
      employeeCount: Number(row.employee_count),
      grossTotal: String(row.gross_total),
      deductionsTotal: String(row.deductions_total),
      netTotal: String(row.net_total)
    })));
  }));

  return router;
}

async function decidePeriod(
  database: PayrollDatabase,
  periodId: string,
  body: unknown,
  decision: "approved" | "rejected",
  actor: Request["auth"]
) {
  if (!isRecord(body)) throw new HttpError(400, "Approval details are required");
  const actorName = actor?.displayName;
  const actorId = actor?.userId;
  const comment = text(body.comment);
  if (!actorName || !actorId) throw new HttpError(401, "Authentication required");
  if (decision === "rejected" && !comment) throw new HttpError(400, "A rejection reason is required");

  await transaction(database, async client => {
    const period = await client.query(
      "SELECT id, status, created_by_user_id FROM payroll_periods WHERE id = $1 FOR UPDATE",
      [periodId]
    );
    if (!period.rows[0]) throw new HttpError(404, "Payroll period not found");
    if (period.rows[0].status !== "pending_approval") {
      throw new HttpError(409, "Only payroll periods awaiting approval can be approved or rejected");
    }
    if (period.rows[0].created_by_user_id === actorId) {
      throw new HttpError(403, "The payroll period submitter cannot approve or reject their own period");
    }
    await client.query(
      "UPDATE payroll_periods SET status = $1, decision_at = now(), rejection_reason = $2 WHERE id = $3",
      [decision, decision === "rejected" ? comment : null, periodId]
    );
    await client.query(
      `INSERT INTO payroll_approvals (id, payroll_period_id, action, actor_name, comment, actor_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id("APR"), periodId, decision, actorName, comment, actorId]
    );
  });
}

