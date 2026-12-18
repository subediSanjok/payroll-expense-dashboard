import { createHash, randomUUID } from "node:crypto";
import { Router, type Request, type RequestHandler, type Response } from "express";
import { Decimal } from "decimal.js";
import type { Pool, PoolClient } from "pg";
import { readJournalDraft, validateJournalDraft } from "./accounting-engine-domain.js";

type AccountingDatabase = Pick<Pool, "query" | "connect">;

function asyncRoute(handler: (request: Request, response: Response) => Promise<void>): RequestHandler {
  return (request, response, next) => {
    void handler(request, response).catch(next);
  };
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function uniqueViolation(error: unknown) {
  return record(error) && error.code === "23505";
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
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

function normalizeJournal(row: Record<string, unknown>) {
  const rawLines = Array.isArray(row.lines) ? row.lines : [];
  return {
    id: row.id,
    legalEntityId: row.legal_entity_id,
    accountingPeriodId: row.accounting_period_id,
    journalNumber: row.journal_number ?? null,
    sourceType: row.source_type,
    sourceRecordId: row.source_record_id ?? null,
    accountingDate: row.accounting_date,
    currencyCode: String(row.currency_code).trim(),
    narration: row.narration,
    status: row.status,
    createdByUserId: row.created_by_user_id,
    approvedByUserId: row.approved_by_user_id ?? null,
    postedByUserId: row.posted_by_user_id ?? null,
    postedAt: row.posted_at ?? null,
    debitTotal: row.debit_total ?? "0.0000",
    creditTotal: row.credit_total ?? "0.0000",
    lines: rawLines.map(line => {
      const item = line as Record<string, unknown>;
      return {
        accountId: item.accountId,
        accountCode: item.accountCode,
        accountName: item.accountName,
        description: item.description,
        debitAmount: item.debitAmount,
        creditAmount: item.creditAmount
      };
    })
  };
}

const journalDetailQuery = `
  SELECT journal.*,
         COALESCE(sum(line.debit_amount), 0)::numeric(20, 4)::text AS debit_total,
         COALESCE(sum(line.credit_amount), 0)::numeric(20, 4)::text AS credit_total,
         COALESCE(json_agg(json_build_object(
           'accountId', line.account_id,
           'accountCode', line.account_code_snapshot,
           'accountName', line.account_name_snapshot,
           'description', line.description,
           'debitAmount', line.debit_amount::text,
           'creditAmount', line.credit_amount::text
         )) FILTER (WHERE line.id IS NOT NULL), '[]'::json) AS lines
  FROM accounting_journals journal
  LEFT JOIN accounting_journal_lines line
    ON line.workspace_id = journal.workspace_id
   AND line.journal_id = journal.id
   AND line.legal_entity_id = journal.legal_entity_id
  WHERE journal.id = $1
  GROUP BY journal.workspace_id, journal.id
`;

export function createAccountingEngineRouter(database: AccountingDatabase) {
  const router = Router();

  router.get("/accounting/general-ledger/account-groups", asyncRoute(async (request, response) => {
    const legalEntityId = text(request.query.legalEntityId);
    const result = await database.query(
      `SELECT id, legal_entity_id, parent_group_id, code, name, account_type, status
       FROM accounting_account_groups
       WHERE $1::text IS NULL OR legal_entity_id = $1
       ORDER BY legal_entity_id, code`,
      [legalEntityId]
    );
    response.json(result.rows.map(row => ({
      id: row.id,
      legalEntityId: row.legal_entity_id,
      parentGroupId: row.parent_group_id ?? null,
      code: row.code,
      name: row.name,
      accountType: row.account_type,
      status: row.status
    })));
  }));

  router.post("/accounting/general-ledger/account-groups", asyncRoute(async (request, response) => {
    const body = request.body;
    const legalEntityId = record(body) ? text(body.legalEntityId) : null;
    const code = record(body) ? text(body.code) : null;
    const name = record(body) ? text(body.name) : null;
    const accountType = record(body) ? text(body.accountType) : null;
    const parentGroupId = record(body) && body.parentGroupId != null && body.parentGroupId !== ""
      ? text(body.parentGroupId)
      : null;
    if (!legalEntityId || !code || !name || !accountType ||
      !["asset", "liability", "equity", "income", "expense"].includes(accountType) ||
      (record(body) && body.parentGroupId != null && body.parentGroupId !== "" && !parentGroupId)) {
      response.status(400).json({ message: "Legal entity, code, name, and a valid account type are required" });
      return;
    }

    if (parentGroupId) {
      const parent = await database.query(
        `SELECT id FROM accounting_account_groups
         WHERE id = $1 AND legal_entity_id = $2 AND account_type = $3 AND status = 'active'`,
        [parentGroupId, legalEntityId, accountType]
      );
      if (!parent.rowCount) {
        response.status(400).json({ message: "Parent group must be active and have the same account type and legal entity" });
        return;
      }
    }
    const created = await database.query(
      `INSERT INTO accounting_account_groups (
         id, legal_entity_id, parent_group_id, code, name, account_type, created_by_user_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT DO NOTHING
       RETURNING id, legal_entity_id, parent_group_id, code, name, account_type, status`,
      [`AG-${randomUUID()}`, legalEntityId, parentGroupId, code, name, accountType, request.auth?.userId ?? null]
    );
    if (!created.rowCount) {
      response.status(409).json({ message: "An account group with this code already exists for the company" });
      return;
    }
    const row = created.rows[0];
    response.status(201).json({
      id: row.id,
      legalEntityId: row.legal_entity_id,
      parentGroupId: row.parent_group_id ?? null,
      code: row.code,
      name: row.name,
      accountType: row.account_type,
      status: row.status
    });
  }));

  router.put("/accounting/general-ledger/account-groups/:id", asyncRoute(async (request, response) => {
    const body = request.body;
    const legalEntityId = record(body) ? text(body.legalEntityId) : null;
    const code = record(body) ? text(body.code) : null;
    const name = record(body) ? text(body.name) : null;
    const accountType = record(body) ? text(body.accountType) : null;
    const parentGroupId = record(body) && body.parentGroupId != null && body.parentGroupId !== ""
      ? text(body.parentGroupId)
      : null;
    if (!legalEntityId || !code || !name || !accountType ||
      !["asset", "liability", "equity", "income", "expense"].includes(accountType) ||
      (record(body) && body.parentGroupId != null && body.parentGroupId !== "" && !parentGroupId)) {
      response.status(400).json({ message: "Legal entity, code, name, and a valid account type are required" });
      return;
    }

    const outcome = await inTransaction(database, async client => {
      const entity = await client.query(
        "SELECT id FROM legal_entities WHERE id = $1 FOR UPDATE",
        [legalEntityId]
      );
      if (!entity.rowCount) return { status: "not_found" as const };
      const current = await client.query(
        `SELECT id, legal_entity_id, account_type, parent_group_id
         FROM accounting_account_groups WHERE id = $1 FOR UPDATE`,
        [request.params.id]
      );
      if (!current.rowCount || current.rows[0].legal_entity_id !== legalEntityId) {
        return { status: "not_found" as const };
      }
      if (parentGroupId) {
        const parent = await client.query(
          `WITH RECURSIVE descendants(id) AS (
             SELECT id FROM accounting_account_groups
             WHERE parent_group_id = $1 AND legal_entity_id = $2
             UNION
             SELECT child.id FROM accounting_account_groups child
             JOIN descendants ON child.parent_group_id = descendants.id
             WHERE child.legal_entity_id = $2
           )
           SELECT id FROM accounting_account_groups
           WHERE id = $3 AND legal_entity_id = $2 AND account_type = $4 AND status = 'active'
             AND id <> $1
             AND NOT EXISTS (SELECT 1 FROM descendants WHERE descendants.id = $3)`,
          [request.params.id, legalEntityId, parentGroupId, accountType]
        );
        if (!parent.rowCount) return { status: "invalid_parent" as const };
      }
      const dependencies = await client.query(
        `SELECT
           EXISTS (
             SELECT 1 FROM accounting_account_groups
             WHERE legal_entity_id = $1 AND parent_group_id = $2
           ) OR EXISTS (
             SELECT 1 FROM accounting_accounts
             WHERE legal_entity_id = $1 AND account_group_id = $2
           ) AS has_dependencies`,
        [legalEntityId, request.params.id]
      );
      const hasDependencies = dependencies.rows[0]?.has_dependencies === true;
      if (hasDependencies &&
        (current.rows[0].account_type !== accountType || current.rows[0].parent_group_id !== parentGroupId)) {
        return { status: "referenced" as const };
      }
      const updated = await client.query(
        `UPDATE accounting_account_groups
         SET code = $3, name = $4, account_type = $5, parent_group_id = $6
         WHERE id = $1 AND legal_entity_id = $2
         RETURNING id, legal_entity_id, parent_group_id, code, name, account_type, status`,
        [request.params.id, legalEntityId, code, name, accountType, parentGroupId]
      );
      return { status: "updated" as const, row: updated.rows[0] };
    }).catch(error => {
      if (uniqueViolation(error)) return { status: "duplicate" as const };
      throw error;
    });
    if (outcome.status === "duplicate") {
      response.status(409).json({ message: "An account group with this code already exists for the company" });
      return;
    }
    if (outcome.status === "not_found") {
      response.status(404).json({ message: "Account group is unavailable for this company" });
      return;
    }
    if (outcome.status === "invalid_parent") {
      response.status(400).json({ message: "Parent group must be active, non-circular, and have the same account type and legal entity" });
      return;
    }
    if (outcome.status === "referenced") {
      response.status(409).json({ message: "A group with child groups or accounts cannot change its type or parent" });
      return;
    }
    response.json({
      id: outcome.row.id,
      legalEntityId: outcome.row.legal_entity_id,
      parentGroupId: outcome.row.parent_group_id ?? null,
      code: outcome.row.code,
      name: outcome.row.name,
      accountType: outcome.row.account_type,
      status: outcome.row.status
    });
  }));

  router.delete("/accounting/general-ledger/account-groups/:id", asyncRoute(async (request, response) => {
    const outcome = await inTransaction(database, async client => {
      const group = await client.query(
        `SELECT id, legal_entity_id FROM accounting_account_groups
         WHERE id = $1 FOR UPDATE`,
        [request.params.id]
      );
      if (!group.rowCount) return "not_found" as const;
      const dependencies = await client.query(
        `SELECT
           EXISTS (
             SELECT 1 FROM accounting_account_groups
             WHERE legal_entity_id = $1 AND parent_group_id = $2
           ) OR EXISTS (
             SELECT 1 FROM accounting_accounts
             WHERE legal_entity_id = $1 AND account_group_id = $2
           ) AS has_dependencies`,
        [group.rows[0].legal_entity_id, request.params.id]
      );
      if (dependencies.rows[0]?.has_dependencies === true) return "referenced" as const;
      const deleted = await client.query(
        "DELETE FROM accounting_account_groups WHERE id = $1 RETURNING id",
        [request.params.id]
      );
      return deleted.rowCount ? "deleted" as const : "not_found" as const;
    });
    if (outcome === "not_found") {
      response.status(404).json({ message: "Account group is unavailable" });
      return;
    }
    if (outcome === "referenced") {
      response.status(409).json({ message: "Account group still contains child groups or accounts" });
      return;
    }
    response.json({ deleted: true });
  }));

  router.get("/accounting/general-ledger/accounts", asyncRoute(async (request, response) => {
    const legalEntityId = text(request.query.legalEntityId);
    const result = await database.query(
      `SELECT account.id, account.legal_entity_id, account.account_group_id,
              account.code, account.name, account.account_type, account.status,
              group_row.name AS group_name
       FROM accounting_accounts account
       JOIN accounting_account_groups group_row
         ON group_row.workspace_id = account.workspace_id
        AND group_row.id = account.account_group_id
        AND group_row.legal_entity_id = account.legal_entity_id
       WHERE $1::text IS NULL OR account.legal_entity_id = $1
       ORDER BY account.legal_entity_id, account.code`,
      [legalEntityId]
    );
    response.json(result.rows.map(row => ({
      id: row.id,
      legalEntityId: row.legal_entity_id,
      accountGroupId: row.account_group_id,
      groupName: row.group_name,
      code: row.code,
      name: row.name,
      accountType: row.account_type,
      status: row.status
    })));
  }));

  router.post("/accounting/general-ledger/accounts", asyncRoute(async (request, response) => {
    const body = request.body;
    const legalEntityId = record(body) ? text(body.legalEntityId) : null;
    const accountGroupId = record(body) ? text(body.accountGroupId) : null;
    const code = record(body) ? text(body.code) : null;
    const name = record(body) ? text(body.name) : null;
    const accountType = record(body) ? text(body.accountType) : null;
    if (!legalEntityId || !accountGroupId || !code || !name || !accountType ||
      !["asset", "liability", "equity", "income", "expense"].includes(accountType)) {
      response.status(400).json({ message: "Legal entity, account group, code, name, and a valid account type are required" });
      return;
    }
    const group = await database.query(
      `SELECT id FROM accounting_account_groups
       WHERE id = $1 AND legal_entity_id = $2 AND account_type = $3 AND status = 'active'`,
      [accountGroupId, legalEntityId, accountType]
    );
    if (!group.rowCount) {
      response.status(400).json({ message: "Account group must be active and have the same account type and legal entity" });
      return;
    }
    const created = await database.query(
      `INSERT INTO accounting_accounts (
         id, legal_entity_id, account_group_id, code, name, account_type, created_by_user_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT DO NOTHING
       RETURNING id, legal_entity_id, account_group_id, code, name, account_type, status`,
      [`ACC-${randomUUID()}`, legalEntityId, accountGroupId, code, name, accountType, request.auth?.userId ?? null]
    );
    if (!created.rowCount) {
      response.status(409).json({ message: "An account with this code already exists for the company" });
      return;
    }
    const row = created.rows[0];
    response.status(201).json({
      id: row.id,
      legalEntityId: row.legal_entity_id,
      accountGroupId: row.account_group_id,
      code: row.code,
      name: row.name,
      accountType: row.account_type,
      status: row.status
    });
  }));

  router.put("/accounting/general-ledger/accounts/:id", asyncRoute(async (request, response) => {
    const body = request.body;
    const legalEntityId = record(body) ? text(body.legalEntityId) : null;
    const accountGroupId = record(body) ? text(body.accountGroupId) : null;
    const code = record(body) ? text(body.code) : null;
    const name = record(body) ? text(body.name) : null;
    const accountType = record(body) ? text(body.accountType) : null;
    if (!legalEntityId || !accountGroupId || !code || !name || !accountType ||
      !["asset", "liability", "equity", "income", "expense"].includes(accountType)) {
      response.status(400).json({ message: "Legal entity, account group, code, name, and a valid account type are required" });
      return;
    }
    const outcome = await inTransaction(database, async client => {
      const current = await client.query(
        `SELECT id, legal_entity_id FROM accounting_accounts WHERE id = $1 FOR UPDATE`,
        [request.params.id]
      );
      if (!current.rowCount || current.rows[0].legal_entity_id !== legalEntityId) {
        return { status: "not_found" as const };
      }
      const used = await client.query(
        `SELECT EXISTS (
           SELECT 1 FROM accounting_journal_lines
           WHERE legal_entity_id = $1 AND account_id = $2
         ) AS is_used`,
        [legalEntityId, request.params.id]
      );
      if (used.rows[0]?.is_used === true) return { status: "referenced" as const };
      const group = await client.query(
        `SELECT id FROM accounting_account_groups
         WHERE id = $1 AND legal_entity_id = $2 AND account_type = $3 AND status = 'active'`,
        [accountGroupId, legalEntityId, accountType]
      );
      if (!group.rowCount) return { status: "invalid_group" as const };
      const updated = await client.query(
        `UPDATE accounting_accounts
         SET account_group_id = $3, code = $4, name = $5, account_type = $6
         WHERE id = $1 AND legal_entity_id = $2
         RETURNING id, legal_entity_id, account_group_id, code, name, account_type, status`,
        [request.params.id, legalEntityId, accountGroupId, code, name, accountType]
      );
      return { status: "updated" as const, row: updated.rows[0] };
    }).catch(error => {
      if (uniqueViolation(error)) return { status: "duplicate" as const };
      throw error;
    });
    if (outcome.status === "duplicate") {
      response.status(409).json({ message: "An account with this code already exists for the company" });
      return;
    }
    if (outcome.status === "not_found") {
      response.status(404).json({ message: "Account is unavailable for this company" });
      return;
    }
    if (outcome.status === "referenced") {
      response.status(409).json({ message: "An account referenced by a journal cannot be edited" });
      return;
    }
    if (outcome.status === "invalid_group") {
      response.status(400).json({ message: "Account group must be active and have the same account type and legal entity" });
      return;
    }
    response.json({
      id: outcome.row.id,
      legalEntityId: outcome.row.legal_entity_id,
      accountGroupId: outcome.row.account_group_id,
      code: outcome.row.code,
      name: outcome.row.name,
      accountType: outcome.row.account_type,
      status: outcome.row.status
    });
  }));

  router.delete("/accounting/general-ledger/accounts/:id", asyncRoute(async (request, response) => {
    const outcome = await inTransaction(database, async client => {
      const account = await client.query(
        `SELECT id, legal_entity_id FROM accounting_accounts
         WHERE id = $1 FOR UPDATE`,
        [request.params.id]
      );
      if (!account.rowCount) return "not_found" as const;
      const used = await client.query(
        `SELECT EXISTS (
           SELECT 1 FROM accounting_journal_lines
           WHERE legal_entity_id = $1 AND account_id = $2
         ) AS is_used`,
        [account.rows[0].legal_entity_id, request.params.id]
      );
      if (used.rows[0]?.is_used === true) return "referenced" as const;
      const deleted = await client.query(
        "DELETE FROM accounting_accounts WHERE id = $1 RETURNING id",
        [request.params.id]
      );
      return deleted.rowCount ? "deleted" as const : "not_found" as const;
    });
    if (outcome === "not_found") {
      response.status(404).json({ message: "Account is unavailable" });
      return;
    }
    if (outcome === "referenced") {
      response.status(409).json({ message: "Account is referenced by a journal" });
      return;
    }
    response.json({ deleted: true });
  }));

  router.get("/accounting/general-ledger/trial-balance", asyncRoute(async (request, response) => {
    const legalEntityId = text(request.query.legalEntityId);
    const from = request.query.from;
    const to = request.query.to;
    if (!legalEntityId || !validDate(from) || !validDate(to) || from > to) {
      response.status(400).json({ message: "Legal entity and a valid, ordered from/to date range are required" });
      return;
    }
    const company = await database.query(
      "SELECT currency_code FROM legal_entities WHERE id = $1",
      [legalEntityId]
    );
    if (!company.rowCount) {
      response.status(404).json({ message: "Company is unavailable in this workspace" });
      return;
    }
    const result = await database.query(
      `SELECT account.id AS account_id, account.code, account.name, account.account_type,
              COALESCE(sum(line.debit_amount) FILTER (WHERE journal.id IS NOT NULL), 0)::numeric(20, 4)::text AS debit_total,
              COALESCE(sum(line.credit_amount) FILTER (WHERE journal.id IS NOT NULL), 0)::numeric(20, 4)::text AS credit_total
       FROM accounting_accounts account
       LEFT JOIN accounting_journal_lines line
         ON line.workspace_id = account.workspace_id
        AND line.account_id = account.id
        AND line.legal_entity_id = account.legal_entity_id
       LEFT JOIN accounting_journals journal
         ON journal.workspace_id = line.workspace_id
        AND journal.id = line.journal_id
        AND journal.legal_entity_id = line.legal_entity_id
        AND journal.status = 'posted'
        AND journal.accounting_date BETWEEN $2::date AND $3::date
       WHERE account.legal_entity_id = $1 AND account.status = 'active'
       GROUP BY account.id, account.code, account.name, account.account_type
       ORDER BY account.code`,
      [legalEntityId, from, to]
    );
    const rows = result.rows.map(row => ({
      accountId: row.account_id,
      code: row.code,
      name: row.name,
      accountType: row.account_type,
      debitTotal: String(row.debit_total),
      creditTotal: String(row.credit_total)
    }));
    const debitTotal = rows.reduce((total, row) => total.plus(row.debitTotal), new Decimal(0));
    const creditTotal = rows.reduce((total, row) => total.plus(row.creditTotal), new Decimal(0));
    response.json({
      legalEntityId,
      currencyCode: String(company.rows[0].currency_code).trim(),
      from,
      to,
      accounts: rows,
      debitTotal: debitTotal.toFixed(4),
      creditTotal: creditTotal.toFixed(4)
    });
  }));

  router.get("/accounting/general-ledger/journals", asyncRoute(async (request, response) => {
    const legalEntityId = text(request.query.legalEntityId);
    const result = await database.query(
      `SELECT journal.*,
              COALESCE(sum(line.debit_amount), 0)::numeric(20, 4)::text AS debit_total,
              COALESCE(sum(line.credit_amount), 0)::numeric(20, 4)::text AS credit_total,
              COALESCE(json_agg(json_build_object(
                'accountId', line.account_id,
                'accountCode', line.account_code_snapshot,
                'accountName', line.account_name_snapshot,
                'description', line.description,
                'debitAmount', line.debit_amount::text,
                'creditAmount', line.credit_amount::text
              )) FILTER (WHERE line.id IS NOT NULL), '[]'::json) AS lines
       FROM accounting_journals journal
       LEFT JOIN accounting_journal_lines line
         ON line.workspace_id = journal.workspace_id
        AND line.journal_id = journal.id
        AND line.legal_entity_id = journal.legal_entity_id
       WHERE $1::text IS NULL OR journal.legal_entity_id = $1
       GROUP BY journal.workspace_id, journal.id
       ORDER BY journal.accounting_date DESC, journal.created_at DESC
       LIMIT 200`,
      [legalEntityId]
    );
    response.json(result.rows.map(normalizeJournal));
  }));

  router.post("/accounting/general-ledger/journals", asyncRoute(async (request, response) => {
    const draft = readJournalDraft(request.body);
    const idempotencyKey = text(request.get("Idempotency-Key"));
    if (!draft || !idempotencyKey || idempotencyKey.length > 200) {
      response.status(400).json({ message: "Provide a balanced journal draft and an Idempotency-Key header" });
      return;
    }
    const requestHash = createHash("sha256").update(JSON.stringify(draft)).digest("hex");
    const totals = validateJournalDraft(draft);

    const outcome = await inTransaction(database, async client => {
      const periodResult = await client.query(
        `SELECT entity.currency_code, period.start_date::text, period.end_date::text, period.status
         FROM legal_entities entity
         JOIN accounting_periods period
           ON period.workspace_id = entity.workspace_id
          AND period.legal_entity_id = entity.id
         WHERE entity.id = $1 AND period.id = $2
         FOR UPDATE OF period`,
        [draft.legalEntityId, draft.accountingPeriodId]
      );
      if (!periodResult.rowCount) return { status: "period_not_found" as const };
      const period = periodResult.rows[0];
      if (period.status !== "open" || draft.accountingDate < String(period.start_date).slice(0, 10) ||
        draft.accountingDate > String(period.end_date).slice(0, 10)) {
        return { status: "period_closed" as const };
      }
      const accountIds = [...new Set(draft.lines.map(line => line.accountId))];
      const accounts = await client.query(
        `SELECT id, code, name FROM accounting_accounts
         WHERE legal_entity_id = $1 AND id = ANY($2::text[]) AND status = 'active'
         FOR SHARE`,
        [draft.legalEntityId, accountIds]
      );
      if (accounts.rowCount !== accountIds.length) return { status: "invalid_accounts" as const };
      const accountById = new Map(accounts.rows.map(row => [String(row.id), row]));
      const created = await client.query(
        `INSERT INTO accounting_journals (
           id, legal_entity_id, accounting_period_id, source_type, idempotency_key,
             request_sha256, accounting_date, currency_code, narration, created_by_user_id
         )
           VALUES ($1, $2, $3, 'manual', $4, $5, $6, $7, $8, $9)
         ON CONFLICT DO NOTHING
         RETURNING *`,
        [
          `JRN-${randomUUID()}`, draft.legalEntityId, draft.accountingPeriodId,
            idempotencyKey, requestHash, draft.accountingDate, String(period.currency_code).trim(),
          draft.narration, request.auth?.userId
        ]
      );
      if (!created.rowCount) {
        const existing = await client.query(
            `SELECT journal.*,
                    COALESCE(sum(line.debit_amount), 0)::numeric(20, 4)::text AS debit_total,
                    COALESCE(sum(line.credit_amount), 0)::numeric(20, 4)::text AS credit_total,
                    COALESCE(json_agg(json_build_object(
                      'accountId', line.account_id,
                      'accountCode', line.account_code_snapshot,
                      'accountName', line.account_name_snapshot,
                      'description', line.description,
                      'debitAmount', line.debit_amount::text,
                      'creditAmount', line.credit_amount::text
                    )) FILTER (WHERE line.id IS NOT NULL), '[]'::json) AS lines
             FROM accounting_journals journal
             LEFT JOIN accounting_journal_lines line
               ON line.workspace_id = journal.workspace_id
              AND line.journal_id = journal.id
              AND line.legal_entity_id = journal.legal_entity_id
             WHERE journal.legal_entity_id = $1 AND journal.idempotency_key = $2
               AND journal.created_by_user_id = $3
             GROUP BY journal.workspace_id, journal.id`,
            [draft.legalEntityId, idempotencyKey, request.auth?.userId]
        );
        if (!existing.rowCount) return { status: "duplicate" as const };
        if (existing.rows[0].request_sha256 !== requestHash) return { status: "key_conflict" as const };
        return { status: "replay" as const, journal: existing.rows[0] };
      }
      const journal = created.rows[0];
      for (let index = 0; index < draft.lines.length; index += 1) {
        const line = draft.lines[index];
        if (!line) continue;
        const account = accountById.get(line.accountId);
        if (!account) throw new Error("A validated journal account disappeared before insertion");
        await client.query(
          `INSERT INTO accounting_journal_lines (
             id, workspace_id, journal_id, legal_entity_id, account_id,
             line_number, description, account_code_snapshot, account_name_snapshot,
             debit_amount, credit_amount
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            `JLINE-${randomUUID()}`, journal.workspace_id, journal.id, draft.legalEntityId, line.accountId,
            index + 1, line.description,
            account.code, account.name,
            line.debitAmount, line.creditAmount
          ]
        );
      }
      return {
        status: "created" as const,
        journal: {
          ...journal,
          debit_total: totals.debitTotal,
          credit_total: totals.creditTotal,
          lines: draft.lines.map(line => {
            const account = accounts.rows.find(row => row.id === line.accountId);
            return {
              accountId: line.accountId,
              accountCode: account?.code ?? "",
              accountName: account?.name ?? "",
              description: line.description,
              debitAmount: line.debitAmount,
              creditAmount: line.creditAmount
            };
          })
        }
      };
    });
    if (outcome.status === "period_not_found") {
      response.status(404).json({ message: "Accounting period is unavailable for this company" });
      return;
    }
    if (outcome.status === "period_closed") {
      response.status(409).json({ message: "Journal date must be within an open accounting period" });
      return;
    }
    if (outcome.status === "invalid_accounts") {
      response.status(400).json({ message: "Every journal line must use an active account from the selected company" });
      return;
    }
    if (outcome.status === "duplicate") {
      response.status(409).json({ message: "This idempotency key has already been used for a journal" });
      return;
    }
    if (outcome.status === "key_conflict") {
      response.status(409).json({ message: "This idempotency key was already used with a different journal request" });
      return;
    }
    response.status(outcome.status === "replay" ? 200 : 201).json(normalizeJournal(outcome.journal));
  }));

  router.put("/accounting/general-ledger/journals/:id", asyncRoute(async (request, response) => {
    const draft = readJournalDraft(request.body);
    if (!draft) {
      response.status(400).json({ message: "Provide a valid, balanced journal draft" });
      return;
    }
    const requestHash = createHash("sha256").update(JSON.stringify(draft)).digest("hex");
    const outcome = await inTransaction(database, async client => {
      const current = await client.query(
        `SELECT * FROM accounting_journals
         WHERE id = $1 AND status = 'draft'
           AND (created_by_user_id = $2 OR $3 IN ('owner', 'admin'))
         FOR UPDATE`,
        [request.params.id, request.auth?.userId, request.auth?.role]
      );
      if (!current.rowCount) return { status: "not_editable" as const };
      if (current.rows[0].legal_entity_id !== draft.legalEntityId || current.rows[0].source_type !== "manual") {
        return { status: "not_editable" as const };
      }

      const periodResult = await client.query(
        `SELECT entity.currency_code, period.start_date::text, period.end_date::text, period.status
         FROM legal_entities entity
         JOIN accounting_periods period
           ON period.workspace_id = entity.workspace_id
          AND period.legal_entity_id = entity.id
         WHERE entity.id = $1 AND period.id = $2
         FOR UPDATE OF period`,
        [draft.legalEntityId, draft.accountingPeriodId]
      );
      if (!periodResult.rowCount) return { status: "period_not_found" as const };
      const period = periodResult.rows[0];
      if (period.status !== "open" || draft.accountingDate < String(period.start_date).slice(0, 10) ||
        draft.accountingDate > String(period.end_date).slice(0, 10)) {
        return { status: "period_closed" as const };
      }
      const accountIds = [...new Set(draft.lines.map(line => line.accountId))];
      const accounts = await client.query(
        `SELECT id, code, name FROM accounting_accounts
         WHERE legal_entity_id = $1 AND id = ANY($2::text[]) AND status = 'active'
         FOR SHARE`,
        [draft.legalEntityId, accountIds]
      );
      if (accounts.rowCount !== accountIds.length) return { status: "invalid_accounts" as const };

      await client.query(
        `UPDATE accounting_journals
         SET accounting_period_id = $2, accounting_date = $3, currency_code = $4,
             narration = $5, request_sha256 = $6
         WHERE id = $1`,
        [
          request.params.id, draft.accountingPeriodId, draft.accountingDate,
          String(period.currency_code).trim(), draft.narration, requestHash
        ]
      );
      await client.query(
        "DELETE FROM accounting_journal_lines WHERE journal_id = $1",
        [request.params.id]
      );
      const accountById = new Map(accounts.rows.map(row => [String(row.id), row]));
      for (let index = 0; index < draft.lines.length; index += 1) {
        const line = draft.lines[index];
        if (!line) continue;
        const account = accountById.get(line.accountId);
        if (!account) throw new Error("A validated journal account disappeared before insertion");
        await client.query(
          `INSERT INTO accounting_journal_lines (
             id, workspace_id, journal_id, legal_entity_id, account_id,
             line_number, description, account_code_snapshot, account_name_snapshot,
             debit_amount, credit_amount
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            `JLINE-${randomUUID()}`, current.rows[0].workspace_id, request.params.id, draft.legalEntityId,
            line.accountId, index + 1, line.description, account.code, account.name,
            line.debitAmount, line.creditAmount
          ]
        );
      }
      const updated = await client.query(journalDetailQuery, [request.params.id]);
      return { status: "updated" as const, journal: updated.rows[0] };
    });
    if (outcome.status === "not_editable") {
      response.status(409).json({ message: "Only an editable manual draft journal can be changed" });
      return;
    }
    if (outcome.status === "period_not_found") {
      response.status(404).json({ message: "Accounting period is unavailable for this company" });
      return;
    }
    if (outcome.status === "period_closed") {
      response.status(409).json({ message: "Journal date must be within an open accounting period" });
      return;
    }
    if (outcome.status === "invalid_accounts") {
      response.status(400).json({ message: "Every journal line must use an active account from the selected company" });
      return;
    }
    response.json(normalizeJournal(outcome.journal));
  }));

  router.delete("/accounting/general-ledger/journals/:id", asyncRoute(async (request, response) => {
    const deleted = await inTransaction(database, async client => {
      const journal = await client.query(
        `SELECT id FROM accounting_journals
         WHERE id = $1 AND status = 'draft'
           AND (created_by_user_id = $2 OR $3 IN ('owner', 'admin'))
         FOR UPDATE`,
        [request.params.id, request.auth?.userId, request.auth?.role]
      );
      if (!journal.rowCount) return false;
      await client.query("DELETE FROM accounting_journal_lines WHERE journal_id = $1", [request.params.id]);
      const result = await client.query(
        "DELETE FROM accounting_journals WHERE id = $1 AND status = 'draft' RETURNING id",
        [request.params.id]
      );
      return Boolean(result.rowCount);
    });
    if (!deleted) {
      response.status(409).json({ message: "Only an editable draft journal can be deleted" });
      return;
    }
    response.json({ deleted: true });
  }));

  router.post("/accounting/general-ledger/journals/:id/submit", asyncRoute(async (request, response) => {
    const result = await database.query(
      `UPDATE accounting_journals
       SET status = 'pending_review'
      WHERE id = $1 AND status = 'draft' AND created_by_user_id = $2
        AND EXISTS (
          SELECT 1 FROM accounting_periods period
          WHERE period.workspace_id = accounting_journals.workspace_id
            AND period.id = accounting_journals.accounting_period_id
            AND period.legal_entity_id = accounting_journals.legal_entity_id
            AND period.status = 'open'
            AND accounting_journals.accounting_date BETWEEN period.start_date AND period.end_date
        )
       RETURNING *`,
      [request.params.id, request.auth?.userId]
    );
    if (!result.rowCount) {
      response.status(409).json({ message: "Only the preparer can submit a draft journal in an open accounting period" });
      return;
    }
    const journal = await database.query(journalDetailQuery, [request.params.id]);
    if (!journal.rowCount) {
      response.status(500).json({ message: "The submitted journal could not be reloaded" });
      return;
    }
    response.json(normalizeJournal(journal.rows[0]));
  }));

  router.post("/accounting/general-ledger/journals/:id/approve", asyncRoute(async (request, response) => {
    const result = await database.query(
      `UPDATE accounting_journals
       SET status = 'approved', approved_by_user_id = $2, approved_at = now()
       WHERE id = $1 AND status = 'pending_review' AND created_by_user_id <> $2
       RETURNING *`,
      [request.params.id, request.auth?.userId]
    );
    if (!result.rowCount) {
      response.status(409).json({ message: "Journal is unavailable, not awaiting review, or was prepared by the reviewer" });
      return;
    }
    const journal = await database.query(journalDetailQuery, [request.params.id]);
    if (!journal.rowCount) {
      response.status(500).json({ message: "The approved journal could not be reloaded" });
      return;
    }
    response.json(normalizeJournal(journal.rows[0]));
  }));

  router.post("/accounting/general-ledger/journals/:id/post", asyncRoute(async (request, response) => {
    const result = await database.query(
      `UPDATE accounting_journals
       SET status = 'posted', posted_by_user_id = $2
       WHERE id = $1 AND status = 'approved' AND created_by_user_id <> $2
       RETURNING *`,
      [request.params.id, request.auth?.userId]
    );
    if (!result.rowCount) {
      response.status(409).json({ message: "Only an approved journal can be posted by a user other than its preparer" });
      return;
    }
    const journal = await database.query(journalDetailQuery, [request.params.id]);
    if (!journal.rowCount) {
      response.status(500).json({ message: "The posted journal could not be reloaded" });
      return;
    }
    response.json(normalizeJournal(journal.rows[0]));
  }));

  router.post("/accounting/general-ledger/periods/:id/lock", asyncRoute(async (request, response) => {
    const result = await database.query(
      `UPDATE accounting_periods period
       SET status = 'locked', locked_by_user_id = $2, locked_at = now()
       WHERE period.id = $1 AND period.status = 'open'
         AND NOT EXISTS (
           SELECT 1 FROM accounting_journals journal
           WHERE journal.workspace_id = period.workspace_id
             AND journal.accounting_period_id = period.id
             AND journal.legal_entity_id = period.legal_entity_id
             AND journal.status IN ('draft', 'pending_review', 'approved')
         )
       RETURNING period.id, period.legal_entity_id, period.name, period.status, period.locked_at`,
      [request.params.id, request.auth?.userId]
    );
    if (!result.rowCount) {
      response.status(409).json({ message: "Accounting period is unavailable, already locked, or has unposted journals" });
      return;
    }
    response.json({
      id: result.rows[0].id,
      legalEntityId: result.rows[0].legal_entity_id,
      name: result.rows[0].name,
      status: result.rows[0].status,
      lockedAt: result.rows[0].locked_at
    });
  }));

  return router;
}
