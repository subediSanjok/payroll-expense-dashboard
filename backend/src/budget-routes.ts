import { randomUUID } from "node:crypto";
import { Decimal } from "decimal.js";
import { Router, type Request, type RequestHandler, type Response } from "express";
import type { Pool } from "pg";
import { convertAmount, type CurrencyDatabase } from "./currency-routes.js";
import { isSupportedCurrencyCode } from "./currency-utils.js";
import { summarizeBudget } from "./budget-domain.js";

type BudgetDatabase = Pick<Pool, "query">;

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

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function validMonth(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return false;
  const date = new Date(`${value}-01T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 7) === value;
}

function monthFromRequest(value: unknown) {
  if (!validMonth(value)) throw new HttpError(400, "A valid month in YYYY-MM format is required");
  return value;
}

function amountValue(value: unknown, currencyCode: string) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const raw = String(value);
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(raw)) return null;
  let amount: Decimal.Instance;
  try {
    amount = new Decimal(raw);
  } catch {
    return null;
  }
  const digits = new Intl.NumberFormat("en", { style: "currency", currency: currencyCode })
    .resolvedOptions().maximumFractionDigits ?? 2;
  if (amount.decimalPlaces() > digits || amount.greaterThan("99999999999999.9999")) return null;
  return amount.toFixed(4);
}

function totalInCurrency(values: string[], currencyCode: string) {
  const digits = new Intl.NumberFormat("en", { style: "currency", currency: currencyCode })
    .resolvedOptions().maximumFractionDigits ?? 2;
  return values.reduce((sum, amount) => sum.plus(amount), new Decimal(0))
    .toDecimalPlaces(digits, Decimal.ROUND_HALF_UP)
    .toFixed(digits);
}

function normalizeBudget(row: Record<string, unknown>) {
  const month = row.period_month instanceof Date
    ? row.period_month.toISOString().slice(0, 7)
    : String(row.period_month).slice(0, 7);
  return {
    id: String(row.id),
    periodMonth: month,
    category: String(row.category),
    legalEntityId: row.legal_entity_id == null ? null : String(row.legal_entity_id),
    legalEntityName: row.legal_entity_name == null ? null : String(row.legal_entity_name),
    amount: String(row.amount),
    currencyCode: String(row.currency_code).trim(),
    createdBy: row.created_by == null ? null : String(row.created_by),
    createdAt: row.created_at
  };
}

async function validateScope(database: BudgetDatabase, month: string, category: string, legalEntityId: string | null, currentId?: string) {
  const existing = await database.query(
    `SELECT id, legal_entity_id
     FROM expense_budgets
     WHERE period_month = $1::date AND lower(category) = lower($2)`,
    [`${month}-01`, category]
  );
  const conflicts = existing.rows.filter((row: Record<string, unknown>) =>
    row.id !== currentId &&
    (
      legalEntityId === null ||
      row.legal_entity_id == null ||
      String(row.legal_entity_id) === legalEntityId
    )
  );
  if (conflicts.length) {
    throw new HttpError(409, "A global budget and an entity budget cannot overlap for the same category and month");
  }
}

async function readReportingCurrency(database: BudgetDatabase) {
  const result = await database.query(
    "SELECT setting_value FROM workspace_settings WHERE setting_key = 'reporting_currency'"
  );
  if (!result.rows[0]) throw new Error("Reporting currency setting is missing; confirm database migrations completed");
  return String(result.rows[0].setting_value).trim();
}

function normalizeAnalysisRow(
  budget: Record<string, unknown>,
  summary: ReturnType<typeof summarizeBudget>,
  actualMissingCount: number,
  pendingMissingCount: number,
  actualRateTypes: string[],
  pendingRateTypes: string[],
  actualRateSources: string[],
  pendingRateSources: string[]
) {
  return {
    ...normalizeBudget(budget),
    budgetAmount: summary.budgetAmount,
    actualAmount: summary.actualAmount,
    pendingAmount: summary.pendingAmount,
    remainingAmount: summary.remainingAmount,
    utilizationPercent: summary.utilizationPercent,
    status: summary.status,
    actualMissingCount,
    pendingMissingCount,
    actualRateTypes,
    pendingRateTypes,
    actualRateSources,
    pendingRateSources,
    unbudgeted: false
  };
}

export function createBudgetRouter(database: BudgetDatabase) {
  const router = Router();

  router.get("/budgets", asyncRoute(async (request, response) => {
    const month = monthFromRequest(request.query.month);
    const legalEntityId = text(request.query.legalEntityId);
    const result = await database.query(
      `SELECT b.*, le.name AS legal_entity_name
       FROM expense_budgets b
       LEFT JOIN legal_entities le ON le.id = b.legal_entity_id
       WHERE b.period_month = $1::date
         AND ($2::text IS NULL OR b.legal_entity_id IS NULL OR b.legal_entity_id = $2)
       ORDER BY b.category, le.name NULLS FIRST`,
      [`${month}-01`, legalEntityId]
    );
    response.json(result.rows.map((row: Record<string, unknown>) => normalizeBudget(row)));
  }));

  router.post("/budgets", asyncRoute(async (request, response) => {
    const body = request.body;
    if (!record(body)) throw new HttpError(400, "Budget details are required");
    const month = monthFromRequest(body.periodMonth);
    const category = text(body.category);
    const rawEntityId = body.legalEntityId;
    const legalEntityId = rawEntityId == null || rawEntityId === "" ? null : text(rawEntityId);
    const currencyCode = text(body.currencyCode)?.toUpperCase() ?? null;
    const amount = currencyCode && isSupportedCurrencyCode(currencyCode)
      ? amountValue(body.amount, currencyCode)
      : null;
    const createdBy = request.auth?.displayName ?? null;
    if (
      !category || category.length > 100 ||
      (rawEntityId != null && rawEntityId !== "" && !legalEntityId) ||
      !currencyCode || !isSupportedCurrencyCode(currencyCode) || amount === null
    ) {
      throw new HttpError(400, "Provide a category, month, valid amount, currency, and optional legal entity");
    }
    if (legalEntityId) {
      const entity = await database.query("SELECT id FROM legal_entities WHERE id = $1", [legalEntityId]);
      if (!entity.rowCount) throw new HttpError(400, "Legal entity not found");
    }
    await validateScope(database, month, category, legalEntityId);
    const result = await database.query(
      `INSERT INTO expense_budgets (
         id, period_month, category, legal_entity_id, amount, currency_code, created_by
       ) VALUES ($1, $2::date, $3, $4, $5, $6, $7)
       RETURNING *`,
      [`BUD-${randomUUID()}`, `${month}-01`, category, legalEntityId, amount, currencyCode, createdBy]
    );
    response.status(201).json(normalizeBudget(result.rows[0]));
  }));

  router.put("/budgets/:id", asyncRoute(async (request, response) => {
    const body = request.body;
    if (!record(body)) throw new HttpError(400, "Budget details are required");
    const month = monthFromRequest(body.periodMonth);
    const category = text(body.category);
    const rawEntityId = body.legalEntityId;
    const legalEntityId = rawEntityId == null || rawEntityId === "" ? null : text(rawEntityId);
    const currencyCode = text(body.currencyCode)?.toUpperCase() ?? null;
    const amount = currencyCode && isSupportedCurrencyCode(currencyCode)
      ? amountValue(body.amount, currencyCode)
      : null;
    if (
      !category || category.length > 100 ||
      (rawEntityId != null && rawEntityId !== "" && !legalEntityId) ||
      !currencyCode || !isSupportedCurrencyCode(currencyCode) || amount === null
    ) {
      throw new HttpError(400, "Provide a category, month, valid amount, currency, and optional legal entity");
    }
    if (legalEntityId) {
      const entity = await database.query("SELECT id FROM legal_entities WHERE id = $1", [legalEntityId]);
      if (!entity.rowCount) throw new HttpError(400, "Legal entity not found");
    }
    await validateScope(database, month, category, legalEntityId, String(request.params.id));
    const result = await database.query(
      `UPDATE expense_budgets
       SET period_month = $1::date, category = $2, legal_entity_id = $3, amount = $4, currency_code = $5
       WHERE id = $6
       RETURNING *`,
      [`${month}-01`, category, legalEntityId, amount, currencyCode, request.params.id]
    );
    if (!result.rowCount) throw new HttpError(404, "Budget not found");
    response.json(normalizeBudget(result.rows[0]));
  }));

  router.delete("/budgets/:id", asyncRoute(async (request, response) => {
    const result = await database.query("DELETE FROM expense_budgets WHERE id = $1 RETURNING id", [request.params.id]);
    if (!result.rowCount) throw new HttpError(404, "Budget not found");
    response.json({ message: "Budget deleted" });
  }));

  router.get("/budgets/analysis", asyncRoute(async (request, response) => {
    const month = monthFromRequest(request.query.month);
    const legalEntityId = text(request.query.legalEntityId);
    const monthDate = `${month}-01`;
    const [budgetResult, expenseResult, reportingCurrency] = await Promise.all([
      database.query(
        `SELECT b.*, le.name AS legal_entity_name
         FROM expense_budgets b
         LEFT JOIN legal_entities le ON le.id = b.legal_entity_id
         WHERE b.period_month = $1::date
           AND ($2::text IS NULL OR b.legal_entity_id IS NULL OR b.legal_entity_id = $2)
         ORDER BY b.category, le.name NULLS FIRST`,
        [monthDate, legalEntityId]
      ),
      database.query(
        `SELECT e.id, e.category, e.date::text AS date, e.amount::text AS amount,
                e.currency_code, e.status, emp.legal_entity_id,
                le.name AS legal_entity_name
         FROM expenses e
         LEFT JOIN employees emp ON emp.id = e.employee_id
         LEFT JOIN legal_entities le ON le.id = emp.legal_entity_id
         WHERE e.date >= $1::date AND e.date < ($1::date + INTERVAL '1 month')
           AND ($2::text IS NULL OR emp.legal_entity_id = $2)
         ORDER BY e.date, e.id`,
        [monthDate, legalEntityId]
      ),
      readReportingCurrency(database)
    ]);

    type Group = {
      amounts: string[];
      missingCount: number;
      rateTypes: Set<string>;
      rateSources: Set<string>;
      currencyCode: string;
      budget: Record<string, unknown> | null;
      category: string;
      legalEntityId: string | null;
      legalEntityName: string | null;
      unbudgeted: boolean;
    };
    const budgets = budgetResult.rows as Record<string, unknown>[];
    const groups = new Map<string, { approved: Group; pending: Group }>();
    for (const budget of budgets) {
      const normalized = normalizeBudget(budget);
      groups.set(normalized.id, {
        approved: {
          amounts: [], missingCount: 0, rateTypes: new Set(), rateSources: new Set(), currencyCode: normalized.currencyCode,
          budget, category: normalized.category, legalEntityId: normalized.legalEntityId,
          legalEntityName: normalized.legalEntityName, unbudgeted: false
        },
        pending: {
          amounts: [], missingCount: 0, rateTypes: new Set(), rateSources: new Set(), currencyCode: normalized.currencyCode,
          budget, category: normalized.category, legalEntityId: normalized.legalEntityId,
          legalEntityName: normalized.legalEntityName, unbudgeted: false
        }
      });
    }

    const unbudgetedGroups = new Map<string, { approved: Group; pending: Group }>();
    const findBudget = (expense: Record<string, unknown>) => {
      const category = String(expense.category).toLocaleLowerCase();
      const entityId = expense.legal_entity_id == null ? null : String(expense.legal_entity_id);
      const scoped = budgets.find(row =>
        String(row.category).toLocaleLowerCase() === category &&
        row.legal_entity_id != null && String(row.legal_entity_id) === entityId
      );
      return scoped ?? budgets.find(row =>
        String(row.category).toLocaleLowerCase() === category && row.legal_entity_id == null
      ) ?? null;
    };

    for (const expense of expenseResult.rows as Record<string, unknown>[]) {
      if (expense.status !== "Approved" && expense.status !== "Pending") continue;
      const budget = findBudget(expense);
      const category = String(expense.category);
      const entityId = expense.legal_entity_id == null ? null : String(expense.legal_entity_id);
      const entityName = expense.legal_entity_name == null ? null : String(expense.legal_entity_name);
      const key = budget
        ? String(budget.id)
        : `${entityId ?? "unassigned"}:${category.toLocaleLowerCase()}`;
      const target = budget
        ? groups.get(key)!
        : (() => {
            if (!unbudgetedGroups.has(key)) {
              const makeGroup = (): Group => ({
                amounts: [], missingCount: 0, rateTypes: new Set(), rateSources: new Set(), currencyCode: reportingCurrency,
                budget: null, category, legalEntityId: entityId, legalEntityName: entityName, unbudgeted: true
              });
              unbudgetedGroups.set(key, { approved: makeGroup(), pending: makeGroup() });
            }
            return unbudgetedGroups.get(key)!;
          })();
      const bucket = expense.status === "Approved" ? target.approved : target.pending;
      const converted = await convertAmount(
        database as CurrencyDatabase,
        new Decimal(String(expense.amount)),
        String(expense.currency_code).trim(),
        target.approved.currencyCode,
        String(expense.date).slice(0, 10)
      );
      if (!converted) {
        bucket.missingCount += 1;
      } else {
        bucket.amounts.push(converted.amount);
        bucket.rateTypes.add(converted.rateType);
        converted.sources.forEach(source => bucket.rateSources.add(source));
      }
    }

    const resultRows: Record<string, unknown>[] = budgets.map(budget => {
      const normalized = normalizeBudget(budget);
      const group = groups.get(normalized.id)!;
      return normalizeAnalysisRow(
        budget,
        summarizeBudget(
          normalized.amount,
          group.approved.missingCount ? null : group.approved.amounts,
          group.pending.missingCount ? null : group.pending.amounts,
          normalized.currencyCode
        ),
        group.approved.missingCount,
        group.pending.missingCount,
        [...group.approved.rateTypes].sort(),
        [...group.pending.rateTypes].sort(),
        [...group.approved.rateSources].sort(),
        [...group.pending.rateSources].sort()
      );
    });
    for (const group of unbudgetedGroups.values()) {
      const actual = group.approved.missingCount
        ? null
        : totalInCurrency(group.approved.amounts, reportingCurrency);
      const pending = group.pending.missingCount
        ? null
        : totalInCurrency(group.pending.amounts, reportingCurrency);
      resultRows.push({
        id: `unbudgeted:${group.approved.legalEntityId ?? "unassigned"}:${group.approved.category}`,
        periodMonth: month,
        category: group.approved.category,
        legalEntityId: group.approved.legalEntityId,
        legalEntityName: group.approved.legalEntityName,
        amount: null,
        budgetAmount: null,
        currencyCode: reportingCurrency,
        createdBy: null,
        createdAt: null,
        actualAmount: actual,
        pendingAmount: pending,
        remainingAmount: null,
        utilizationPercent: null,
        status: "unbudgeted" as const,
        actualMissingCount: group.approved.missingCount,
        pendingMissingCount: group.pending.missingCount,
        actualRateTypes: [...group.approved.rateTypes].sort(),
        pendingRateTypes: [...group.pending.rateTypes].sort(),
        actualRateSources: [...group.approved.rateSources].sort(),
        pendingRateSources: [...group.pending.rateSources].sort(),
        unbudgeted: true
      });
    }
    response.json({ periodMonth: month, reportingCurrency, items: resultRows });
  }));

  return router;
}
