import { Decimal } from "decimal.js";

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export type JournalLineInput = {
  accountId: string;
  description: string;
  debitAmount: string;
  creditAmount: string;
};

export type JournalDraftInput = {
  legalEntityId: string;
  accountingPeriodId: string;
  accountingDate: string;
  narration: string;
  lines: JournalLineInput[];
};

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function amount(value: unknown): Decimal | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(raw)) return null;
  const parsed = new Decimal(raw);
  return parsed.isFinite() && parsed.greaterThanOrEqualTo(0) ? parsed : null;
}

export function readJournalDraft(value: unknown): JournalDraftInput | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const legalEntityId = text(body.legalEntityId);
  const accountingPeriodId = text(body.accountingPeriodId);
  const accountingDate = body.accountingDate;
  const narration = text(body.narration);
  if (!legalEntityId || !accountingPeriodId || !validDate(accountingDate) || !narration || narration.length > 500) return null;
  if (!Array.isArray(body.lines) || body.lines.length < 2 || body.lines.length > 100) return null;

  const lines: JournalLineInput[] = [];
  let debitTotal = new Decimal(0);
  let creditTotal = new Decimal(0);
  for (const rawLine of body.lines) {
    if (typeof rawLine !== "object" || rawLine === null || Array.isArray(rawLine)) return null;
    const line = rawLine as Record<string, unknown>;
    const accountId = text(line.accountId);
    const description = text(line.description);
    const debitAmount = amount(line.debitAmount);
    const creditAmount = amount(line.creditAmount);
    if (
      !accountId || !description || description.length > 240 ||
      !debitAmount || !creditAmount ||
      debitAmount.greaterThan(0) === creditAmount.greaterThan(0)
    ) return null;
    debitTotal = debitTotal.plus(debitAmount);
    creditTotal = creditTotal.plus(creditAmount);
    lines.push({
      accountId,
      description,
      debitAmount: debitAmount.toFixed(4),
      creditAmount: creditAmount.toFixed(4)
    });
  }
  if (debitTotal.isZero() || !debitTotal.equals(creditTotal)) return null;
  return { legalEntityId, accountingPeriodId, accountingDate, narration, lines };
}

export function validateJournalDraft(input: JournalDraftInput) {
  const debit = input.lines.reduce((sum, line) => sum.plus(line.debitAmount), new Decimal(0));
  const credit = input.lines.reduce((sum, line) => sum.plus(line.creditAmount), new Decimal(0));
  return {
    lineCount: input.lines.length,
    debitTotal: debit.toFixed(4),
    creditTotal: credit.toFixed(4),
    balanced: input.lines.length >= 2 && debit.greaterThan(0) && debit.equals(credit)
  };
}
