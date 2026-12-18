import { createHash } from "node:crypto";

export type SandboxPaymentItem = {
  paymentReference: string;
  employeeId: string;
  accountLast4: string;
  amount: string;
  currencyCode: string;
};

export type PaymentFileResult = {
  fileName: string;
  contentType: string;
  formatCode: string;
  content: string;
  sha256: string;
};

export interface PaymentAdapter {
  readonly providerCode: "SANDBOX" | "BANK_APPROVED_FILE" | "NCHL_CORPORATEPAY" | "NCHL_NPI";
  readonly mode: "sandbox" | "disabled" | "approved";
  generate(items: SandboxPaymentItem[], batchId: string): PaymentFileResult;
  parseReconciliation(_content: string): Array<{
    providerReference: string;
    amount: string;
    currencyCode: string;
    providerStatus: string;
    providerMessage: string | null;
  }>;
}

export class SandboxPaymentAdapter implements PaymentAdapter {
  readonly providerCode = "SANDBOX" as const;
  readonly mode = "sandbox" as const;

  generate(items: SandboxPaymentItem[], batchId: string): PaymentFileResult {
    const header = "payment_reference,employee_id,account_last4,amount,currency_code";
    const rows = items.map(item =>
      [
        item.paymentReference,
        item.employeeId,
        item.accountLast4,
        item.amount,
        item.currencyCode
      ].join(",")
    );
    const content = [header, ...rows].join("\n") + "\n";
    return {
      fileName: `sandbox-salary-${batchId}.csv`,
      contentType: "text/csv",
      formatCode: "SANDBOX_CSV_V1",
      content,
      sha256: createHash("sha256").update(content).digest("hex")
    };
  }

  parseReconciliation(content: string) {
    const lines = content.split(/\r?\n/).filter(line => line.trim());
    if (lines.length < 2) return [];
    const header = lines[0]?.split(",").map(value => value.trim());
    if (!header) return [];
    const records: Array<{
      providerReference: string;
      amount: string;
      currencyCode: string;
      providerStatus: string;
      providerMessage: string | null;
    }> = [];
    for (const line of lines.slice(1)) {
      const values = line.split(",").map(value => value.trim());
      const row = Object.fromEntries(header.map((key, index) => [key, values[index] ?? ""]));
      if (!row.provider_reference || !row.amount || !row.currency_code || !row.provider_status) continue;
      records.push({
        providerReference: row.provider_reference,
        amount: row.amount,
        currencyCode: row.currency_code,
        providerStatus: row.provider_status,
        providerMessage: row.provider_message || null
      });
    }
    return records;
  }
}
