import { randomUUID } from "node:crypto";
import { Decimal } from "decimal.js";
import { Router, type Request, type RequestHandler, type Response } from "express";
import type { Pool } from "pg";
import { isSupportedCurrencyCode } from "./currency-utils.js";

export type CurrencyDatabase = Pick<Pool, "query">;

type ExchangeRate = {
  id: string;
  fromCurrency: string;
  toCurrency: string;
  rate: string;
  effectiveFrom: string;
  rateType: "demo" | "verified";
  sourceName: string;
  sourceUrl: string | null;
  notes: string | null;
  createdAt: string;
};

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

function currencyCode(value: unknown): string | null {
  const code = text(value)?.toUpperCase();
  return code && isSupportedCurrencyCode(code) ? code : null;
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function decimal(value: unknown): Decimal.Instance | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const raw = String(value);
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,12})?$/.test(raw)) return null;
  try {
    const parsed = new Decimal(raw);
    return parsed.isFinite() ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeRate(row: Record<string, unknown>): ExchangeRate {
  return {
    id: String(row.id),
    fromCurrency: String(row.from_currency).trim(),
    toCurrency: String(row.to_currency).trim(),
    rate: String(row.rate),
    effectiveFrom: row.effective_from instanceof Date
      ? row.effective_from.toISOString().slice(0, 10)
      : String(row.effective_from).slice(0, 10),
    rateType: row.rate_type as ExchangeRate["rateType"],
    sourceName: String(row.source_name),
    sourceUrl: row.source_url == null ? null : String(row.source_url),
    notes: row.notes == null ? null : String(row.notes),
    createdAt: String(row.created_at)
  };
}

async function getReportingCurrency(database: CurrencyDatabase) {
  const result = await database.query(
    "SELECT setting_value FROM workspace_settings WHERE setting_key = 'reporting_currency'"
  );
  if (!result.rows[0]) throw new Error("Reporting currency setting is missing; confirm database migrations completed");
  return String(result.rows[0].setting_value).trim();
}

async function latestRate(database: CurrencyDatabase, from: string, to: string, date: string) {
  const result = await database.query(
    `SELECT id, from_currency, to_currency, rate, effective_from, rate_type, source_name, source_url
     FROM exchange_rates
     WHERE from_currency = $1 AND to_currency = $2 AND effective_from <= $3::date
     ORDER BY effective_from DESC
     LIMIT 1`,
    [from, to, date]
  );
  if (!result.rows[0]) return null;
  return {
    rate: new Decimal(String(result.rows[0].rate)),
    type: result.rows[0].rate_type as "demo" | "verified",
    effectiveFrom: result.rows[0].effective_from instanceof Date
      ? result.rows[0].effective_from.toISOString().slice(0, 10)
      : String(result.rows[0].effective_from).slice(0, 10),
    sourceName: String(result.rows[0].source_name),
    sourceUrl: result.rows[0].source_url == null ? null : String(result.rows[0].source_url)
  };
}

export async function lookupRate(database: CurrencyDatabase, from: string, to: string, date: string) {
  if (from === to) {
    return {
      rate: new Decimal(1),
      type: "identity" as const,
      effectiveFrom: date,
      sources: [] as string[]
    };
  }
  const direct = await latestRate(database, from, to, date);
  if (direct) {
    return {
      rate: direct.rate,
      type: direct.type,
      effectiveFrom: direct.effectiveFrom,
      sources: [direct.sourceName]
    };
  }
  const inverse = await latestRate(database, to, from, date);
  if (inverse) {
    return {
      rate: new Decimal(1).div(inverse.rate),
      type: inverse.type,
      effectiveFrom: inverse.effectiveFrom,
      sources: [inverse.sourceName]
    };
  }
  if (from !== "USD" && to !== "USD") {
    const [toUsd, fromUsd] = await Promise.all([
      latestRate(database, from, "USD", date),
      latestRate(database, "USD", to, date)
    ]);
    if (toUsd && fromUsd) {
      return {
        rate: toUsd.rate.mul(fromUsd.rate),
        type: toUsd.type === "demo" || fromUsd.type === "demo" ? "demo" as const : "verified" as const,
        effectiveFrom: [toUsd.effectiveFrom, fromUsd.effectiveFrom].sort().slice(-1)[0],
        sources: [...new Set([toUsd.sourceName, fromUsd.sourceName])]
      };
    }
  }
  return null;
}

export async function convertAmount(
  database: CurrencyDatabase,
  amount: Decimal.Instance,
  from: string,
  to: string,
  date: string
) {
  const quote = await lookupRate(database, from, to, date);
  if (!quote) return null;
  const digits = new Intl.NumberFormat("en", { style: "currency", currency: to })
    .resolvedOptions().maximumFractionDigits ?? 2;
  return {
    amount: amount.mul(quote.rate).toDecimalPlaces(digits, Decimal.ROUND_HALF_UP).toFixed(digits),
    currencyCode: to,
    rate: quote.rate.toSignificantDigits(16).toString(),
    rateType: quote.type,
    effectiveFrom: quote.effectiveFrom,
    sources: quote.sources
  };
}

export function createCurrencyRouter(database: CurrencyDatabase) {
  const router = Router();

  router.get("/reporting-currency", asyncRoute(async (_request, response) => {
    response.json({ currencyCode: await getReportingCurrency(database) });
  }));

  router.put("/reporting-currency", asyncRoute(async (request, response) => {
    const code = record(request.body) ? currencyCode(request.body.currencyCode) : null;
    if (!code) throw new HttpError(400, "Reporting currency must be a three-letter ISO currency code");
    const result = await database.query(
      `INSERT INTO workspace_settings (setting_key, setting_value, updated_at)
       VALUES ('reporting_currency', $1, now())
       ON CONFLICT (workspace_id, setting_key) DO UPDATE
       SET setting_value = EXCLUDED.setting_value, updated_at = now()
       RETURNING setting_value`,
      [code]
    );
    response.json({ currencyCode: String(result.rows[0].setting_value).trim() });
  }));

  router.get("/exchange-rates", asyncRoute(async (_request, response) => {
    const result = await database.query(
      `SELECT * FROM exchange_rates
       ORDER BY effective_from DESC, from_currency, to_currency, created_at DESC`
    );
    response.json(result.rows.map((row: Record<string, unknown>) => normalizeRate(row)));
  }));

  router.post("/exchange-rates", asyncRoute(async (request, response) => {
    const body = request.body;
    if (!record(body)) throw new HttpError(400, "Exchange rate data is required");
    const from = currencyCode(body.fromCurrency);
    const to = currencyCode(body.toCurrency);
    const rate = decimal(body.rate);
    const effectiveFrom = body.effectiveFrom;
    const rateType = body.rateType;
    const sourceName = text(body.sourceName);
    const sourceUrl = text(body.sourceUrl);
    const notes = text(body.notes);
    if (
      !from || !to || from === to || !rate || !rate.isPositive() ||
      rate.greaterThanOrEqualTo("1000000000000") || !validDate(effectiveFrom) ||
      (rateType !== "demo" && rateType !== "verified") || !sourceName ||
      (rateType === "verified" && !sourceUrl)
    ) {
      throw new HttpError(400, "Provide valid currencies, a positive rate, effective date, and source; user-attested rates require a source URL");
    }
    if (sourceUrl) {
      try {
        const parsed = new URL(sourceUrl);
        if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Unsupported protocol");
        if (rateType === "verified" && parsed.protocol !== "https:") throw new Error("HTTPS required");
      } catch {
        throw new HttpError(400, "Rate source URL must be a valid HTTPS URL for user-attested rates");
      }
    }
    const result = await database.query(
      `INSERT INTO exchange_rates (
         id, from_currency, to_currency, rate, effective_from, rate_type, source_name, source_url, notes
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [`FX-${randomUUID()}`, from, to, rate.toFixed(12), effectiveFrom, rateType, sourceName, sourceUrl, notes]
    );
    response.status(201).json(normalizeRate(result.rows[0]));
  }));

  router.post("/reporting-conversions", asyncRoute(async (request, response) => {
    const body = request.body;
    if (!record(body) || !Array.isArray(body.items) || body.items.length > 500) {
      throw new HttpError(400, "Provide up to 500 conversion items");
    }
    const reportingCurrency = await getReportingCurrency(database);
    const items = await Promise.all(body.items.map(async (value: unknown) => {
      if (!record(value)) throw new HttpError(400, "Each conversion item must be an object");
      const id = text(value.id);
      const amount = decimal(value.amount);
      const from = currencyCode(value.currencyCode);
      const date = value.effectiveDate;
      if (!id || !amount || amount.isNegative() || !from || !validDate(date)) {
        throw new HttpError(400, "Each conversion requires an id, non-negative decimal amount, currency, and effective date");
      }
      const conversion = await convertAmount(database, amount, from, reportingCurrency, date);
      if (!conversion) {
        return { id, amount: null, currencyCode: reportingCurrency, rate: null, rateType: null, effectiveFrom: null, sources: [] };
      }
      return { id, ...conversion };
    }));
    response.json({ currencyCode: reportingCurrency, items });
  }));

  return router;
}
