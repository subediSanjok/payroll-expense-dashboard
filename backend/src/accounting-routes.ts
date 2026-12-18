import { randomUUID } from "node:crypto";
import { Router, type Request, type RequestHandler, type Response } from "express";
import type { Pool, PoolClient } from "pg";

type AccountingDatabase = Pick<Pool, "query" | "connect">;

const requiredMappingCodes = [
  "basic_salary",
  "allowances",
  "bonuses",
  "overtime",
  "employer_contributions",
  "employee_tax_deductions",
  "ssf_liabilities",
  "salary_payable",
  "travel_expenses",
  "office_expenses",
  "employee_reimbursements",
  "bank_accounts"
] as const;
const requiredMappingCodeSet = new Set<string>(requiredMappingCodes);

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

function date(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value ? null : value;
}

function readCompany(value: unknown) {
  if (!isRecord(value)) return null;
  const legalEntityId = text(value.legalEntityId);
  const tallyCompanyName = text(value.tallyCompanyName);
  const externalCompanyId = value.externalCompanyId == null || value.externalCompanyId === ""
    ? null
    : text(value.externalCompanyId);
  if (!legalEntityId || !tallyCompanyName || (value.externalCompanyId != null && value.externalCompanyId !== "" && !externalCompanyId)) {
    return null;
  }
  return { legalEntityId, tallyCompanyName, externalCompanyId };
}

function readCostCentre(value: unknown) {
  if (!isRecord(value)) return null;
  const legalEntityId = text(value.legalEntityId);
  const departmentId = value.departmentId == null || value.departmentId === "" ? null : text(value.departmentId);
  const code = text(value.code);
  const name = text(value.name);
  if (!legalEntityId || !code || !name || (value.departmentId != null && value.departmentId !== "" && !departmentId)) {
    return null;
  }
  return { legalEntityId, departmentId, code, name };
}

function readMapping(value: unknown) {
  if (!isRecord(value)) return null;
  const accountingCompanyId = text(value.accountingCompanyId);
  const accountingLedgerId = text(value.accountingLedgerId);
  const sourceCode = text(value.sourceCode)?.toLowerCase();
  const departmentId = value.departmentId == null || value.departmentId === "" ? null : text(value.departmentId);
  const costCentreId = value.costCentreId == null || value.costCentreId === "" ? null : text(value.costCentreId);
  const effectiveFrom = date(value.effectiveFrom);
  if (
    !accountingCompanyId || !accountingLedgerId || !sourceCode ||
    !requiredMappingCodeSet.has(sourceCode) || !effectiveFrom ||
    (value.departmentId != null && value.departmentId !== "" && !departmentId) ||
    (value.costCentreId != null && value.costCentreId !== "" && !costCentreId)
  ) return null;
  return { accountingCompanyId, accountingLedgerId, sourceCode, departmentId, costCentreId, effectiveFrom };
}

async function inTransaction<T>(database: AccountingDatabase, action: (client: PoolClient) => Promise<T>) {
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

function readPeriod(value: unknown) {
  if (!isRecord(value)) return null;
  const legalEntityId = text(value.legalEntityId);
  const name = text(value.name);
  const startDate = date(value.startDate);
  const endDate = date(value.endDate);
  if (!legalEntityId || !name || !startDate || !endDate || endDate < startDate) return null;
  return { legalEntityId, name, startDate, endDate };
}

function normalizeCompany(row: Record<string, unknown>) {
  return {
    id: row.id,
    legalEntityId: row.legal_entity_id,
    legalEntityName: row.legal_entity_name,
    tallyCompanyName: row.tally_company_name,
    externalCompanyId: row.external_company_id ?? null,
    currencyCode: String(row.currency_code).trim(),
    identityStatus: row.identity_status,
    connectionStatus: row.connection_status ?? "unconfigured",
    createdAt: row.created_at
  };
}

function normalizeCostCentre(row: Record<string, unknown>) {
  return {
    id: row.id,
    legalEntityId: row.legal_entity_id,
    legalEntityName: row.legal_entity_name,
    departmentId: row.department_id ?? null,
    departmentName: row.department_name ?? null,
    code: row.code,
    name: row.name,
    status: row.status,
    createdAt: row.created_at
  };
}

function normalizeMapping(row: Record<string, unknown>) {
  return {
    id: row.id,
    accountingCompanyId: row.accounting_company_id,
    legalEntityId: row.legal_entity_id,
    sourceCode: row.source_code,
    accountingLedgerId: row.accounting_ledger_id,
    ledgerName: row.ledger_name,
    departmentId: row.department_id ?? null,
    costCentreId: row.cost_centre_id ?? null,
    mappingVersion: row.mapping_version,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to ?? null,
    status: row.status,
    verificationStatus: row.verification_status,
    createdAt: row.created_at
  };
}

export function createAccountingRouter(database: AccountingDatabase) {
  const router = Router();

  router.get("/accounting/overview", asyncRoute(async (_request, response) => {
    const result = await database.query(
      `SELECT
         (SELECT count(*)::int FROM accounting_companies) AS company_count,
         (SELECT count(*)::int FROM accounting_ledgers) AS ledger_count,
         (SELECT count(*)::int FROM ledger_mappings WHERE status = 'active') AS active_mapping_count,
         (SELECT count(*)::int FROM cost_centres WHERE status = 'active') AS cost_centre_count,
         (SELECT count(*)::int FROM accounting_periods WHERE status = 'open') AS open_period_count`
    );
    response.json({
      companyCount: Number(result.rows[0].company_count),
      ledgerCount: Number(result.rows[0].ledger_count),
      activeMappingCount: Number(result.rows[0].active_mapping_count),
      costCentreCount: Number(result.rows[0].cost_centre_count),
      openPeriodCount: Number(result.rows[0].open_period_count)
    });
  }));

  router.get("/accounting/companies", asyncRoute(async (_request, response) => {
    const result = await database.query(
      `SELECT company.*, entity.name AS legal_entity_name, entity.currency_code,
              connection.status AS connection_status
       FROM accounting_companies company
       JOIN legal_entities entity
         ON entity.workspace_id = company.workspace_id AND entity.id = company.legal_entity_id
       LEFT JOIN tally_connections connection
         ON connection.workspace_id = company.workspace_id
        AND connection.accounting_company_id = company.id
       ORDER BY entity.name, company.tally_company_name`
    );
    response.json(result.rows.map(normalizeCompany));
  }));

  router.post("/accounting/companies", asyncRoute(async (request, response) => {
    const company = readCompany(request.body);
    if (!company) {
      response.status(400).json({ message: "Legal entity and Tally company name are required; external company ID must be text" });
      return;
    }

    const entityResult = await database.query(
      "SELECT currency_code FROM legal_entities WHERE id = $1",
      [company.legalEntityId]
    );
    if (!entityResult.rowCount) {
      response.status(400).json({ message: "Legal entity is unavailable in this workspace" });
      return;
    }

    const client = await database.connect();
    let createdRows: Record<string, unknown>[] = [];
    try {
      await client.query("BEGIN");
      const created = await client.query(
        `INSERT INTO accounting_companies (
           id, legal_entity_id, tally_company_name, external_company_id,
           currency_code, created_by_user_id
         )
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT DO NOTHING
         RETURNING *`,
        [
          `ACCT-${randomUUID()}`,
          company.legalEntityId,
          company.tallyCompanyName,
          company.externalCompanyId,
          String(entityResult.rows[0].currency_code).trim(),
          request.auth?.userId ?? null
        ]
      );
      if (created.rowCount) {
        createdRows = created.rows;
        await client.query(
          `INSERT INTO tally_connections (
             id, accounting_company_id, legal_entity_id, created_by_user_id
           )
           VALUES ($1, $2, $3, $4)`,
          [
            `TCON-${randomUUID()}`,
            created.rows[0].id,
            company.legalEntityId,
            request.auth?.userId ?? null
          ]
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    if (!createdRows.length) {
      response.status(409).json({ message: "This accounting company or external company ID is already registered for the legal entity" });
      return;
    }
    response.status(201).json(normalizeCompany({
      ...createdRows[0],
      legal_entity_name: null,
      connection_status: "unconfigured"
    }));
  }));

  router.get("/accounting/companies/:companyId/ledgers", asyncRoute(async (request, response) => {
    const result = await database.query(
      `SELECT id, accounting_company_id, ledger_name, parent_group, verification_status, imported_at
       FROM accounting_ledgers
       WHERE accounting_company_id = $1
       ORDER BY lower(ledger_name)`,
      [request.params.companyId]
    );
    response.json(result.rows.map(row => ({
      id: row.id,
      accountingCompanyId: row.accounting_company_id,
      ledgerName: row.ledger_name,
      parentGroup: row.parent_group ?? null,
      verificationStatus: row.verification_status,
      importedAt: row.imported_at
    })));
  }));

  router.get("/accounting/mappings", asyncRoute(async (request, response) => {
    const companyId = text(request.query.companyId);
    const result = await database.query(
      `SELECT mapping.*, ledger.ledger_name, ledger.verification_status
       FROM ledger_mappings mapping
       JOIN accounting_ledgers ledger
         ON ledger.workspace_id = mapping.workspace_id
        AND ledger.id = mapping.accounting_ledger_id
        AND ledger.accounting_company_id = mapping.accounting_company_id
       WHERE $1::text IS NULL OR mapping.accounting_company_id = $1
       ORDER BY mapping.accounting_company_id, mapping.source_code, mapping.mapping_version DESC`,
      [companyId]
    );
    response.json(result.rows.map(normalizeMapping));
  }));

  router.post("/accounting/mappings", asyncRoute(async (request, response) => {
    const mapping = readMapping(request.body);
    if (!mapping) {
      response.status(400).json({ message: "A valid company, ledger, source code, and effective date are required" });
      return;
    }
    const outcome = await inTransaction(database, async client => {
      const target = await client.query(
        `SELECT company.legal_entity_id, ledger.verification_status, ledger.ledger_name
         FROM accounting_companies company
         JOIN accounting_ledgers ledger
           ON ledger.workspace_id = company.workspace_id
          AND ledger.accounting_company_id = company.id
         WHERE company.id = $1 AND ledger.id = $2
         FOR UPDATE OF company, ledger`,
        [mapping.accountingCompanyId, mapping.accountingLedgerId]
      );
      if (!target.rowCount) return { status: "not_found" as const };
      const legalEntityId = target.rows[0].legal_entity_id;
      if (mapping.departmentId) {
        const department = await client.query(
          "SELECT id FROM departments WHERE id = $1 AND legal_entity_id = $2",
          [mapping.departmentId, legalEntityId]
        );
        if (!department.rowCount) return { status: "invalid_department" as const };
      }
      if (mapping.costCentreId) {
        const costCentre = await client.query(
          "SELECT id FROM cost_centres WHERE id = $1 AND legal_entity_id = $2 AND status = 'active'",
          [mapping.costCentreId, legalEntityId]
        );
        if (!costCentre.rowCount) return { status: "invalid_cost_centre" as const };
      }
      const nextVersion = await client.query(
        `SELECT COALESCE(max(mapping_version), 0)::int + 1 AS next_version
         FROM ledger_mappings
         WHERE accounting_company_id = $1 AND source_code = $2
           AND department_id IS NOT DISTINCT FROM $3
           AND cost_centre_id IS NOT DISTINCT FROM $4`,
        [mapping.accountingCompanyId, mapping.sourceCode, mapping.departmentId, mapping.costCentreId]
      );
      const created = await client.query(
        `INSERT INTO ledger_mappings (
           id, accounting_company_id, legal_entity_id, source_code, accounting_ledger_id,
           department_id, cost_centre_id, mapping_version, effective_from, created_by_user_id
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING *`,
        [
          `MAP-${randomUUID()}`, mapping.accountingCompanyId, legalEntityId,
          mapping.sourceCode, mapping.accountingLedgerId, mapping.departmentId,
          mapping.costCentreId, nextVersion.rows[0].next_version, mapping.effectiveFrom,
          request.auth?.userId ?? null
        ]
      );
      return {
        status: "created" as const,
        row: {
          ...created.rows[0],
          ledger_name: target.rows[0].ledger_name,
          verification_status: target.rows[0].verification_status
        }
      };
    });
    if (outcome.status === "not_found") {
      response.status(404).json({ message: "Company or ledger master not found" });
      return;
    }
    if (outcome.status === "invalid_department") {
      response.status(400).json({ message: "Department must belong to the accounting company's legal entity" });
      return;
    }
    if (outcome.status === "invalid_cost_centre") {
      response.status(400).json({ message: "Cost centre must be active and belong to the accounting company's legal entity" });
      return;
    }
    response.status(201).json(normalizeMapping(outcome.row));
  }));

  router.post("/accounting/mappings/:id/validate", asyncRoute(async (request, response) => {
    const result = await database.query(
      `SELECT mapping.*, ledger.ledger_name, ledger.verification_status
       FROM ledger_mappings mapping
       JOIN accounting_ledgers ledger
         ON ledger.workspace_id = mapping.workspace_id
        AND ledger.id = mapping.accounting_ledger_id
       WHERE mapping.id = $1`,
      [request.params.id]
    );
    if (!result.rowCount) {
      response.status(404).json({ message: "Ledger mapping not found" });
      return;
    }
    const mapping = result.rows[0];
    const issues: string[] = [];
    if (mapping.verification_status !== "verified") issues.push("Ledger master has not been verified against Tally.");
    if (mapping.status !== "active") issues.push("Mapping is not active.");
    if (mapping.effective_to && String(mapping.effective_to) < new Date().toISOString().slice(0, 10)) {
      issues.push("Mapping is expired.");
    }
    response.json({ valid: issues.length === 0, issues, mapping: normalizeMapping(mapping) });
  }));

  router.post("/accounting/mappings/:id/activate", asyncRoute(async (request, response) => {
    const client = await database.connect();
    let activated: Record<string, unknown> | null = null;
    let failure: "not_found" | "unverified" | null = null;
    try {
      await client.query("BEGIN");
      const current = await client.query(
        `SELECT mapping.*, ledger.verification_status, ledger.ledger_name
         FROM ledger_mappings mapping
         JOIN accounting_ledgers ledger
           ON ledger.workspace_id = mapping.workspace_id
          AND ledger.id = mapping.accounting_ledger_id
         WHERE mapping.id = $1 AND mapping.status = 'draft'
         FOR UPDATE OF mapping, ledger`,
        [request.params.id]
      );
      if (!current.rowCount) {
        failure = "not_found";
      } else if (current.rows[0].verification_status !== "verified") {
        failure = "unverified";
      } else {
        const mapping = current.rows[0];
        await client.query(
          "SELECT id FROM accounting_companies WHERE id = $1 FOR UPDATE",
          [mapping.accounting_company_id]
        );
        const version = await client.query(
          `SELECT COALESCE(max(mapping_version), 0)::int + 1 AS next_version
           FROM ledger_mappings
           WHERE accounting_company_id = $1 AND source_code = $2
             AND department_id IS NOT DISTINCT FROM $3
             AND cost_centre_id IS NOT DISTINCT FROM $4`,
          [
            mapping.accounting_company_id, mapping.source_code,
            mapping.department_id, mapping.cost_centre_id
          ]
        );
        await client.query(
          `UPDATE ledger_mappings
           SET status = 'superseded'
           WHERE accounting_company_id = $1 AND source_code = $2
             AND department_id IS NOT DISTINCT FROM $3
             AND cost_centre_id IS NOT DISTINCT FROM $4
             AND status = 'active'`,
          [
            mapping.accounting_company_id, mapping.source_code,
            mapping.department_id, mapping.cost_centre_id
          ]
        );
        const result = await client.query(
          `UPDATE ledger_mappings
           SET status = 'active', mapping_version = $1
           WHERE id = $2
           RETURNING *`,
          [version.rows[0].next_version, request.params.id]
        );
        activated = { ...result.rows[0], ledger_name: mapping.ledger_name, verification_status: mapping.verification_status };
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    if (failure === "not_found") {
      response.status(404).json({ message: "Draft mapping not found" });
      return;
    }
    if (failure === "unverified") {
      response.status(409).json({ message: "Tally ledger master must be verified before a mapping can be activated" });
      return;
    }
    if (!activated) {
      response.status(500).json({ message: "Mapping activation did not complete" });
      return;
    }
    response.json(normalizeMapping(activated));
  }));

  router.get("/accounting/cost-centres", asyncRoute(async (request, response) => {
    const legalEntityId = text(request.query.legalEntityId);
    const result = await database.query(
      `SELECT centre.*, entity.name AS legal_entity_name, department.name AS department_name
       FROM cost_centres centre
       JOIN legal_entities entity
         ON entity.workspace_id = centre.workspace_id AND entity.id = centre.legal_entity_id
       LEFT JOIN departments department
         ON department.workspace_id = centre.workspace_id AND department.id = centre.department_id
       WHERE ($1::text IS NULL OR centre.legal_entity_id = $1)
       ORDER BY entity.name, centre.code`,
      [legalEntityId]
    );
    response.json(result.rows.map(normalizeCostCentre));
  }));

  router.post("/accounting/cost-centres", asyncRoute(async (request, response) => {
    const centre = readCostCentre(request.body);
    if (!centre) {
      response.status(400).json({ message: "Legal entity, code, and name are required" });
      return;
    }
    if (centre.departmentId) {
      const department = await database.query(
        "SELECT id FROM departments WHERE id = $1 AND legal_entity_id = $2",
        [centre.departmentId, centre.legalEntityId]
      );
      if (!department.rowCount) {
        response.status(400).json({ message: "Department must belong to the selected legal entity" });
        return;
      }
    }
    const result = await database.query(
      `INSERT INTO cost_centres (id, legal_entity_id, department_id, code, name, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [
        `CC-${randomUUID()}`, centre.legalEntityId, centre.departmentId,
        centre.code, centre.name, request.auth?.userId ?? null
      ]
    );
    if (!result.rowCount) {
      response.status(409).json({ message: "A cost-centre code with this value already exists for the legal entity" });
      return;
    }
    response.status(201).json(normalizeCostCentre({
      ...result.rows[0], legal_entity_name: null, department_name: null
    }));
  }));

  router.get("/accounting/periods", asyncRoute(async (request, response) => {
    const legalEntityId = text(request.query.legalEntityId);
    const result = await database.query(
      `SELECT period.*, entity.name AS legal_entity_name
       FROM accounting_periods period
       JOIN legal_entities entity
         ON entity.workspace_id = period.workspace_id AND entity.id = period.legal_entity_id
       WHERE $1::text IS NULL OR period.legal_entity_id = $1
       ORDER BY period.start_date DESC`,
      [legalEntityId]
    );
    response.json(result.rows.map(row => ({
      id: row.id,
      legalEntityId: row.legal_entity_id,
      legalEntityName: row.legal_entity_name,
      name: row.name,
      startDate: row.start_date,
      endDate: row.end_date,
      status: row.status,
      lockedAt: row.locked_at ?? null
    })));
  }));

  router.post("/accounting/periods", asyncRoute(async (request, response) => {
    const period = readPeriod(request.body);
    if (!period) {
      response.status(400).json({ message: "Legal entity, name, and a valid non-reversed date range are required" });
      return;
    }
    const client = await database.connect();
    let createdPeriod: Record<string, unknown> | null = null;
    let periodConflict = false;
    let entityMissing = false;
    try {
      await client.query("BEGIN");
      const entity = await client.query(
        "SELECT id FROM legal_entities WHERE id = $1 FOR UPDATE",
        [period.legalEntityId]
      );
      entityMissing = !entity.rowCount;
      const overlaps = entityMissing ? { rowCount: 0 } : await client.query(
        `SELECT id FROM accounting_periods
         WHERE legal_entity_id = $1 AND start_date <= $3 AND end_date >= $2
         LIMIT 1`,
        [period.legalEntityId, period.startDate, period.endDate]
      );
      if (entityMissing) {
        periodConflict = false;
      } else if (overlaps.rowCount) {
        periodConflict = true;
      } else {
        const result = await client.query(
          `INSERT INTO accounting_periods (id, legal_entity_id, name, start_date, end_date, created_by_user_id)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING *`,
          [
            `APER-${randomUUID()}`, period.legalEntityId, period.name,
            period.startDate, period.endDate, request.auth?.userId ?? null
          ]
        );
        createdPeriod = result.rows[0] ?? null;
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    if (periodConflict) {
      response.status(409).json({ message: "Accounting period overlaps an existing period for this legal entity" });
      return;
    }
    if (entityMissing || !createdPeriod) {
      response.status(400).json({ message: "Legal entity is unavailable in this workspace" });
      return;
    }
    response.status(201).json({
      id: createdPeriod.id,
      legalEntityId: createdPeriod.legal_entity_id,
      legalEntityName: null,
      name: createdPeriod.name,
      startDate: createdPeriod.start_date,
      endDate: createdPeriod.end_date,
      status: createdPeriod.status,
      lockedAt: createdPeriod.locked_at ?? null
    });
  }));

  router.put("/accounting/periods/:id", asyncRoute(async (request, response) => {
    const period = readPeriod(request.body);
    if (!period) {
      response.status(400).json({ message: "Legal entity, name, and a valid non-reversed date range are required" });
      return;
    }
    const client = await database.connect();
    let updatedPeriod: Record<string, unknown> | null = null;
    let conflict: "missing" | "locked" | "referenced" | "overlap" | null = null;
    try {
      await client.query("BEGIN");
      const entity = await client.query(
        "SELECT id FROM legal_entities WHERE id = $1 FOR UPDATE",
        [period.legalEntityId]
      );
      if (!entity.rowCount) {
        conflict = "missing";
      } else {
        const current = await client.query(
          `SELECT id, legal_entity_id, status FROM accounting_periods
           WHERE id = $1 FOR UPDATE`,
          [request.params.id]
        );
        if (!current.rowCount || current.rows[0].legal_entity_id !== period.legalEntityId) {
          conflict = "missing";
        } else if (current.rows[0].status !== "open") {
          conflict = "locked";
        } else {
          const journals = await client.query(
            `SELECT EXISTS (
               SELECT 1 FROM accounting_journals
               WHERE legal_entity_id = $1 AND accounting_period_id = $2
             ) AS has_journals`,
            [period.legalEntityId, request.params.id]
          );
          const sequences = await client.query(
            `SELECT EXISTS (
               SELECT 1 FROM accounting_voucher_sequences
               WHERE legal_entity_id = $1 AND accounting_period_id = $2
             ) AS has_sequences`,
            [period.legalEntityId, request.params.id]
          );
          if (journals.rows[0]?.has_journals === true || sequences.rows[0]?.has_sequences === true) {
            conflict = "referenced";
          } else {
            const overlaps = await client.query(
              `SELECT id FROM accounting_periods
               WHERE legal_entity_id = $1 AND id <> $2
                 AND start_date <= $4 AND end_date >= $3
               LIMIT 1`,
              [period.legalEntityId, request.params.id, period.startDate, period.endDate]
            );
            if (overlaps.rowCount) {
              conflict = "overlap";
            } else {
              const result = await client.query(
                `UPDATE accounting_periods
                 SET name = $3, start_date = $4, end_date = $5
                 WHERE id = $1 AND legal_entity_id = $2 AND status = 'open'
                 RETURNING *`,
                [request.params.id, period.legalEntityId, period.name, period.startDate, period.endDate]
              );
              updatedPeriod = result.rows[0] ?? null;
            }
          }
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    if (conflict === "missing") {
      response.status(404).json({ message: "Open accounting period is unavailable for this company" });
      return;
    }
    if (conflict === "locked") {
      response.status(409).json({ message: "Locked accounting periods cannot be changed" });
      return;
    }
    if (conflict === "referenced") {
      response.status(409).json({ message: "An accounting period with journals or voucher sequences cannot be changed" });
      return;
    }
    if (conflict === "overlap") {
      response.status(409).json({ message: "Accounting period overlaps an existing period for this legal entity" });
      return;
    }
    if (!updatedPeriod) {
      response.status(409).json({ message: "Accounting period could not be updated" });
      return;
    }
    response.json({
      id: updatedPeriod.id,
      legalEntityId: updatedPeriod.legal_entity_id,
      legalEntityName: null,
      name: updatedPeriod.name,
      startDate: updatedPeriod.start_date,
      endDate: updatedPeriod.end_date,
      status: updatedPeriod.status,
      lockedAt: updatedPeriod.locked_at ?? null
    });
  }));

  router.delete("/accounting/periods/:id", asyncRoute(async (request, response) => {
    const client = await database.connect();
    let deleted = false;
    let conflict: "missing" | "locked" | "referenced" | null = null;
    try {
      await client.query("BEGIN");
      const current = await client.query(
        `SELECT id, legal_entity_id, status FROM accounting_periods
         WHERE id = $1 FOR UPDATE`,
        [request.params.id]
      );
      if (!current.rowCount) {
        conflict = "missing";
      } else if (current.rows[0].status !== "open") {
        conflict = "locked";
      } else {
        const journals = await client.query(
          `SELECT EXISTS (
             SELECT 1 FROM accounting_journals
             WHERE legal_entity_id = $1 AND accounting_period_id = $2
           ) AS has_journals`,
          [current.rows[0].legal_entity_id, request.params.id]
        );
        const sequences = await client.query(
          `SELECT EXISTS (
             SELECT 1 FROM accounting_voucher_sequences
             WHERE legal_entity_id = $1 AND accounting_period_id = $2
           ) AS has_sequences`,
          [current.rows[0].legal_entity_id, request.params.id]
        );
        if (journals.rows[0]?.has_journals === true || sequences.rows[0]?.has_sequences === true) {
          conflict = "referenced";
        } else {
          const result = await client.query(
            "DELETE FROM accounting_periods WHERE id = $1 AND status = 'open' RETURNING id",
            [request.params.id]
          );
          deleted = Boolean(result.rowCount);
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    if (conflict === "missing") {
      response.status(404).json({ message: "Accounting period is unavailable" });
      return;
    }
    if (conflict === "locked") {
      response.status(409).json({ message: "Locked accounting periods cannot be deleted" });
      return;
    }
    if (conflict === "referenced" || !deleted) {
      response.status(409).json({ message: "Accounting period has accounting records and cannot be deleted" });
      return;
    }
    response.json({ deleted: true });
  }));

  router.post("/accounting/mappings/validate", asyncRoute(async (request, response) => {
    const companyId = isRecord(request.body) ? text(request.body.accountingCompanyId) : null;
    if (!companyId) {
      response.status(400).json({ message: "Accounting company is required" });
      return;
    }
    const result = await database.query(
      `SELECT mapping.source_code, mapping.status, ledger.verification_status
       FROM ledger_mappings mapping
       JOIN accounting_ledgers ledger
         ON ledger.workspace_id = mapping.workspace_id
        AND ledger.id = mapping.accounting_ledger_id
       WHERE mapping.accounting_company_id = $1`,
      [companyId]
    );
    const missing = requiredMappingCodes.filter(code =>
      !result.rows.some(row => row.source_code === code && row.status === "active" && row.verification_status === "verified")
    );
    const unverified = result.rows
      .filter(row => row.status === "active" && row.verification_status !== "verified")
      .map(row => row.source_code as string);
    response.json({
      valid: missing.length === 0 && unverified.length === 0,
      requiredSourceCodes: [...requiredMappingCodes],
      missingSourceCodes: missing,
      unverifiedSourceCodes: [...new Set(unverified)]
    });
  }));

  return router;
}
