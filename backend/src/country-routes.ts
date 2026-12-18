import { randomUUID } from "node:crypto";
import { Router, type Request, type RequestHandler, type Response } from "express";
import type { Pool } from "pg";

type CountryDatabase = Pick<Pool, "query">;

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asyncRoute(handler: (request: Request, response: Response) => Promise<void>): RequestHandler {
  return (request, response, next) => {
    void handler(request, response).catch(next);
  };
}

export function createCountryRouter(database: CountryDatabase) {
  const router = Router();

  router.get("/country-modules", asyncRoute(async (_request, response) => {
    const result = await database.query(
      "SELECT * FROM country_module_registry ORDER BY jurisdiction_code, module_type"
    );
    response.json(result.rows);
  }));

  router.post("/country-modules/placeholders", asyncRoute(async (request, response) => {
    if (!request.auth || !["owner", "admin"].includes(request.auth.role)) {
      throw new HttpError(403, "Country module configuration permission required");
    }
    if (!isRecord(request.body)) throw new HttpError(400, "Invalid country module placeholder");
    const jurisdictionCode = text(request.body.jurisdictionCode)?.toUpperCase();
    const moduleType = request.body.moduleType;
    const implementationNotes = text(request.body.implementationNotes);
    if (!jurisdictionCode || !/^[A-Z]{2}$/.test(jurisdictionCode) ||
      !["payroll", "tax", "social_security", "payment"].includes(String(moduleType))) {
      throw new HttpError(400, "Provide a valid country code and module type");
    }
    if (jurisdictionCode === "NP") throw new HttpError(400, "Nepal modules are managed by the controlled migration registry");
    const result = await database.query(
      `INSERT INTO country_module_registry (
         id, jurisdiction_code, module_type, status, readiness_label, implementation_notes
       ) VALUES ($1,$2,$3,'placeholder','Not compliance-reviewed',$4)
       ON CONFLICT (workspace_id, jurisdiction_code, module_type)
       DO NOTHING
       RETURNING *`,
      [`CMR-${randomUUID()}`, jurisdictionCode, moduleType,
        implementationNotes ?? "Future jurisdiction placeholder; not compliant or production-ready."]
    );
    if (!result.rowCount) throw new HttpError(409, "The country module placeholder already exists");
    response.status(201).json(result.rows[0]);
  }));

  return router;
}
