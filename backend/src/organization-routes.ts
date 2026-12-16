import { randomUUID } from "node:crypto";
import { Router, type Request, type RequestHandler, type Response } from "express";
import type { Pool } from "pg";
import { isSupportedCurrencyCode } from "./currency-utils.js";

type QueryDatabase = Pick<Pool, "query">;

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

function readLegalEntity(value: unknown) {
  if (!record(value)) return null;
  const name = text(value.name);
  const countryCode = text(value.countryCode)?.toUpperCase();
  const currencyCode = text(value.currencyCode)?.toUpperCase();
  const timezone = text(value.timezone) ?? "UTC";
  if (!name || !countryCode || !/^[A-Z]{2}$/.test(countryCode) || !currencyCode || !isSupportedCurrencyCode(currencyCode)) return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    return null;
  }
  return { name, countryCode, currencyCode, timezone };
}

function readDepartment(value: unknown) {
  if (!record(value)) return null;
  const name = text(value.name);
  const legalEntityId = value.legalEntityId == null || value.legalEntityId === "" ? null : text(value.legalEntityId);
  if (!name || (value.legalEntityId != null && value.legalEntityId !== "" && !legalEntityId)) return null;
  return { name, legalEntityId };
}

function normalizeLegalEntity(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    countryCode: String(row.country_code).trim(),
    currencyCode: String(row.currency_code).trim(),
    timezone: row.timezone,
    createdAt: row.created_at
  };
}

function normalizeDepartment(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    legalEntityId: row.legal_entity_id ?? null,
    legalEntityName: row.legal_entity_name ?? null
  };
}

export function createOrganizationRouter(database: QueryDatabase) {
  const router = Router();

  router.get("/legal-entities", asyncRoute(async (_request, response) => {
    const result = await database.query("SELECT * FROM legal_entities ORDER BY name");
    response.json(result.rows.map(normalizeLegalEntity));
  }));

  router.post("/legal-entities", asyncRoute(async (request, response) => {
    const entity = readLegalEntity(request.body);
    if (!entity) {
      response.status(400).json({ message: "Legal entity requires a name, ISO country code, ISO currency code, and valid timezone" });
      return;
    }
    const result = await database.query(
      `INSERT INTO legal_entities (id, name, country_code, currency_code, timezone)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [`ENT-${randomUUID()}`, entity.name, entity.countryCode, entity.currencyCode, entity.timezone]
    );
    response.status(201).json(normalizeLegalEntity(result.rows[0]));
  }));

  router.put("/legal-entities/:id", asyncRoute(async (request, response) => {
    const entity = readLegalEntity(request.body);
    if (!entity) {
      response.status(400).json({ message: "Legal entity requires a name, ISO country code, ISO currency code, and valid timezone" });
      return;
    }
    const existing = await database.query(
      "SELECT country_code, currency_code FROM legal_entities WHERE id = $1",
      [request.params.id]
    );
    if (!existing.rowCount) {
      response.status(404).json({ message: "Legal entity not found" });
      return;
    }
    const jurisdictionChanged =
      String(existing.rows[0].country_code).trim() !== entity.countryCode ||
      String(existing.rows[0].currency_code).trim() !== entity.currencyCode;
    if (jurisdictionChanged) {
      const usage = await database.query(
        `SELECT
           (SELECT count(*) FROM employees WHERE legal_entity_id = $1)::int AS employee_count,
           (SELECT count(*) FROM payroll_periods WHERE legal_entity_id = $1)::int AS period_count`,
        [request.params.id]
      );
      if (Number(usage.rows[0].employee_count) > 0 || Number(usage.rows[0].period_count) > 0) {
        response.status(409).json({ message: "Country and currency cannot change after employees or payroll periods are assigned. Create a new legal entity and reassign employees." });
        return;
      }
    }
    const result = await database.query(
      `UPDATE legal_entities
       SET name = $1, country_code = $2, currency_code = $3, timezone = $4
       WHERE id = $5 RETURNING *`,
      [entity.name, entity.countryCode, entity.currencyCode, entity.timezone, request.params.id]
    );
    if (!result.rowCount) {
      response.status(404).json({ message: "Legal entity not found" });
      return;
    }
    response.json(normalizeLegalEntity(result.rows[0]));
  }));

  router.delete("/legal-entities/:id", asyncRoute(async (request, response) => {
    const result = await database.query("DELETE FROM legal_entities WHERE id = $1 RETURNING id", [request.params.id]);
    if (!result.rowCount) {
      response.status(404).json({ message: "Legal entity not found" });
      return;
    }
    response.json({ message: "Legal entity deleted" });
  }));

  router.get("/departments", asyncRoute(async (request, response) => {
    const legalEntityId = text(request.query.legalEntityId);
    const result = await database.query(
      `SELECT d.*, le.name AS legal_entity_name
       FROM departments d
       LEFT JOIN legal_entities le ON le.id = d.legal_entity_id
       WHERE $1::text IS NULL OR d.legal_entity_id = $1
       ORDER BY d.name`,
      [legalEntityId]
    );
    response.json(result.rows.map(normalizeDepartment));
  }));

  router.post("/departments", asyncRoute(async (request, response) => {
    const department = readDepartment(request.body);
    if (!department) {
      response.status(400).json({ message: "Department name is required and legalEntityId must be valid" });
      return;
    }
    const result = await database.query(
      `INSERT INTO departments (id, name, legal_entity_id)
       VALUES ($1, $2, $3) RETURNING *`,
      [`DEP-${randomUUID()}`, department.name, department.legalEntityId]
    );
    response.status(201).json(normalizeDepartment(result.rows[0]));
  }));

  router.put("/departments/:id", asyncRoute(async (request, response) => {
    const department = readDepartment(request.body);
    if (!department) {
      response.status(400).json({ message: "Department name is required and legalEntityId must be valid" });
      return;
    }
    const result = await database.query(
      `UPDATE departments SET name = $1, legal_entity_id = $2 WHERE id = $3 RETURNING *`,
      [department.name, department.legalEntityId, request.params.id]
    );
    if (!result.rowCount) {
      response.status(404).json({ message: "Department not found" });
      return;
    }
    response.json(normalizeDepartment(result.rows[0]));
  }));

  router.delete("/departments/:id", asyncRoute(async (request, response) => {
    const result = await database.query("DELETE FROM departments WHERE id = $1 RETURNING id", [request.params.id]);
    if (!result.rowCount) {
      response.status(404).json({ message: "Department not found" });
      return;
    }
    response.json({ message: "Department deleted" });
  }));

  return router;
}
