import { randomUUID } from "node:crypto";
import { Router, type Request, type RequestHandler, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { isSupportedCurrencyCode } from "./currency-utils.js";
import {
  calculatePayroll,
  PayrollConfigurationError,
  type CompensationInput,
  type MoneyValue,
  type PayrollFrequency
} from "./payroll-domain.js";

type PayrollDatabase = Pick<Pool, "query" | "connect">;
type QueryExecutor = Pick<PoolClient, "query">;

const frequencies = ["monthly", "semi_monthly", "biweekly", "weekly", "custom"] as const;
const componentTypes = ["earning", "deduction", "employer_contribution"] as const;
const calculationMethods = ["fixed", "percentage"] as const;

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
    status: row.status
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
    (sourceVerifiedOn !== null && !validDate(sourceVerifiedOn))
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
    sourceVerifiedOn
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
    status: row.status as CompensationInput["status"]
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
         is_statutory, jurisdiction_code, source_url, source_verified_on, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
       RETURNING *`,
      [
        id("COMP"), employeeId, component.code, component.name, component.componentType,
        component.calculationMethod, component.amount, component.percentageBasis, component.currencyCode,
        component.frequency, component.effectiveFrom, component.effectiveTo, component.isStatutory,
        component.jurisdictionCode, component.sourceUrl, component.sourceVerifiedOn, status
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
           source_verified_on = $14, status = $15, reviewed_by = NULL, reviewed_at = NULL
       WHERE id = $16 RETURNING *`,
      [
        component.code, component.name, component.componentType, component.calculationMethod,
        component.amount, component.percentageBasis, component.currencyCode, component.frequency,
        component.effectiveFrom, component.effectiveTo, component.isStatutory, component.jurisdictionCode,
        component.sourceUrl, component.sourceVerifiedOn, component.isStatutory ? "draft" : "reviewed",
        componentId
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
        const employeesResult = await client.query(
          `SELECT e.id AS employee_id, e.name AS employee_name, e.salary,
                  COALESCE(e.country_code, le.country_code) AS employee_country_code,
                  le.currency_code,
                  c.id AS component_id, c.code, c.name AS component_name,
                  c.component_type, c.calculation_method, c.amount,
                  c.percentage_basis, c.currency_code AS component_currency,
                  c.frequency AS component_frequency, c.effective_from, c.effective_to,
                  c.is_statutory, c.jurisdiction_code, c.source_url, c.source_verified_on,
                  c.reviewed_by, c.status AS component_status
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
              status: row.component_status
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
          const itemResult = await client.query(
            `INSERT INTO payroll_items (
               id, payroll_period_id, employee_id, employee_name, country_code, currency_code,
               gross_earnings, total_deductions, employer_contributions, net_amount
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             RETURNING id`,
            [
              id("ITEM"), periodId, employeeId, employee.name, employee.countryCode,
              employee.currencyCode, calculation.grossEarnings, calculation.totalDeductions,
              calculation.employerContributions, calculation.netAmount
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

