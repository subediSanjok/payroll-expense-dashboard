import { randomUUID } from "node:crypto";
import { Router, type Request, type RequestHandler, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import { SandboxPaymentAdapter, type SandboxPaymentItem } from "./payment-adapter.js";

type PaymentDatabase = Pick<Pool, "query" | "connect">;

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

function id(prefix: string) {
  return `${prefix}-${randomUUID()}`;
}

function asyncRoute(handler: (request: Request, response: Response) => Promise<void>): RequestHandler {
  return (request, response, next) => {
    void handler(request, response).catch(next);
  };
}

async function transaction<T>(database: PaymentDatabase, work: (client: PoolClient) => Promise<T>) {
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

export function createPaymentRouter(database: PaymentDatabase) {
  const router = Router();

  router.get("/payment-adapters", asyncRoute(async (_request, response) => {
    const result = await database.query(
      "SELECT * FROM payment_adapters ORDER BY jurisdiction_code, provider_code"
    );
    response.json(result.rows);
  }));

  router.post("/payment-adapters", asyncRoute(async (request, response) => {
    if (!request.auth || !["owner", "admin", "finance"].includes(request.auth.role)) {
      throw new HttpError(403, "Payment adapter configuration permission required");
    }
    if (!isRecord(request.body)) throw new HttpError(400, "Invalid payment adapter configuration");
    const jurisdictionCode = text(request.body.jurisdictionCode)?.toUpperCase();
    const name = text(request.body.name);
    const mode = request.body.mode;
    const providerCode = request.body.providerCode;
    if (!jurisdictionCode || !/^[A-Z]{2}$/.test(jurisdictionCode) || !name ||
      providerCode !== "SANDBOX" || mode !== "sandbox") {
      throw new HttpError(400, "Only the provider-independent sandbox adapter can be configured in this phase");
    }
    const result = await database.query(
      `INSERT INTO payment_adapters (
         id, jurisdiction_code, provider_code, name, mode, format_code,
         configuration, status, created_by_user_id
       ) VALUES ($1,$2,'SANDBOX',$3,'sandbox','SANDBOX_CSV_V1',$4,'draft',$5)
       ON CONFLICT (workspace_id, jurisdiction_code, provider_code)
       DO UPDATE SET name = EXCLUDED.name, mode = EXCLUDED.mode,
                     configuration = EXCLUDED.configuration, updated_at = now()
       RETURNING *`,
      [
        id("PADAPTER"), jurisdictionCode, name,
        JSON.stringify({ liveExecutionEnabled: false }),
        request.auth.userId
      ]
    );
    response.status(201).json(result.rows[0]);
  }));

  router.post("/payroll/batches/:id/payment-file/sandbox", asyncRoute(async (request, response) => {
    if (!request.auth || !["owner", "admin", "finance"].includes(request.auth.role)) {
      throw new HttpError(403, "Sandbox payment file permission required");
    }
    const actor = request.auth;
    const batchId = String(request.params.id);
    const result = await transaction(database, async client => {
      const batch = await client.query(
        "SELECT * FROM payroll_batches WHERE id = $1 FOR UPDATE",
        [batchId]
      );
      if (!batch.rowCount) throw new HttpError(404, "Payroll batch not found");
      if (batch.rows[0].status !== "approved") {
        throw new HttpError(409, "Only approved payroll batches can generate sandbox payment files");
      }
      const adapter = await client.query(
        "SELECT * FROM payment_adapters WHERE provider_code = 'SANDBOX' AND mode = 'sandbox' AND status <> 'disabled' LIMIT 1"
      );
      if (!adapter.rowCount) throw new HttpError(409, "Configure a sandbox payment adapter first");
      const items = await client.query(
        `SELECT i.id, i.employee_id, i.net_amount, i.currency_code, e.name AS employee_name
         FROM payroll_items i
         LEFT JOIN employees e ON e.id = i.employee_id
         WHERE i.payroll_period_id = $1
         ORDER BY i.employee_name`,
        [batch.rows[0].payroll_period_id]
      );
      const sandboxItems: SandboxPaymentItem[] = [];
      for (const item of items.rows as Record<string, unknown>[]) {
        const employeeId = String(item.employee_id);
        const bank = await client.query(
          "SELECT account_number_last4 FROM employee_bank_accounts WHERE employee_id = $1 AND verification_status = 'verified' ORDER BY created_at DESC LIMIT 1",
          [employeeId]
        );
        if (!bank.rowCount) throw new HttpError(409, `Verified bank details are required for employee ${employeeId}`);
        sandboxItems.push({
          paymentReference: `PAY-${batchId}-${item.id}`,
          employeeId,
          accountLast4: String(bank.rows[0].account_number_last4),
          amount: String(item.net_amount),
          currencyCode: String(item.currency_code).trim()
        });
      }
      const file = new SandboxPaymentAdapter().generate(sandboxItems, batchId);
      const saved = await client.query(
        `INSERT INTO payroll_payment_files (
           id, payroll_batch_id, adapter_id, format_code, file_name,
           content_type, content_sha256, status, generated_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'generated',$8)
         ON CONFLICT (workspace_id, payroll_batch_id, file_name) DO NOTHING
         RETURNING *`,
        [
          id("PFILE"), batchId, adapter.rows[0].id, file.formatCode, file.fileName,
          file.contentType, file.sha256, actor.userId
        ]
      );
      if (!saved.rowCount) throw new HttpError(409, "The sandbox payment file already exists");
      return { file: saved.rows[0], content: file.content };
    });
    response.status(201).json(result);
  }));

  router.post("/payroll/payment-files/:id/reconciliation", asyncRoute(async (request, response) => {
    if (!request.auth || !["owner", "admin", "finance"].includes(request.auth.role)) {
      throw new HttpError(403, "Payment reconciliation permission required");
    }
    const actor = request.auth;
    if (!isRecord(request.body) || typeof request.body.content !== "string") {
      throw new HttpError(400, "Provide sandbox reconciliation CSV content");
    }
    const fileId = String(request.params.id);
    const records = new SandboxPaymentAdapter().parseReconciliation(request.body.content);
    await transaction(database, async client => {
      const file = await client.query(
        "SELECT * FROM payroll_payment_files WHERE id = $1",
        [fileId]
      );
      if (!file.rowCount) throw new HttpError(404, "Payment file not found");
      for (const record of records) {
        await client.query(
          `INSERT INTO payroll_payment_reconciliation (
             id, payment_file_id, provider_reference, amount, currency_code,
             provider_status, provider_message, reconciled_amount, imported_by_user_id
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            id("RECON"), fileId, record.providerReference, record.amount,
            record.currencyCode, record.providerStatus, record.providerMessage,
            record.providerStatus.toLowerCase() === "paid" ? record.amount : null,
            actor.userId
          ]
        );
      }
      await client.query(
        "UPDATE payroll_payment_files SET status = 'reconciled', reconciled_at = now() WHERE id = $1",
        [fileId]
      );
    });
    response.json({ imported: records.length });
  }));

  return router;
}
