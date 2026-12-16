import { Decimal } from "decimal.js";

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export type BudgetStatus = "on_track" | "near_limit" | "over_budget" | "rate_required";

export type BudgetSummary = {
  budgetAmount: string;
  actualAmount: string | null;
  pendingAmount: string | null;
  remainingAmount: string | null;
  utilizationPercent: string | null;
  status: BudgetStatus;
};

function currencyDigits(currencyCode: string) {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: currencyCode })
      .resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    throw new Error(`Unsupported budget currency code: ${currencyCode}`);
  }
}

function rounded(amount: Decimal.Instance, currencyCode: string) {
  const digits = currencyDigits(currencyCode);
  return amount.toDecimalPlaces(digits, Decimal.ROUND_HALF_UP).toFixed(digits);
}

export function summarizeBudget(
  budgetAmount: string,
  actualAmounts: string[] | null,
  pendingAmounts: string[] | null,
  currencyCode: string
): BudgetSummary {
  const budget = new Decimal(budgetAmount);
  const actual = actualAmounts === null
    ? null
    : actualAmounts.reduce((total, amount) => total.plus(amount), new Decimal(0));
  const pending = pendingAmounts === null
    ? null
    : pendingAmounts.reduce((total, amount) => total.plus(amount), new Decimal(0));
  if (actual === null) {
    return {
      budgetAmount: rounded(budget, currencyCode),
      actualAmount: null,
      pendingAmount: pending === null ? null : rounded(pending, currencyCode),
      remainingAmount: null,
      utilizationPercent: null,
      status: "rate_required"
    };
  }

  const remaining = budget.minus(actual);
  const utilization = budget.isZero()
    ? actual.isZero() ? "0.00" : null
    : actual.div(budget).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
  const status: BudgetStatus = actual.greaterThan(budget)
    ? "over_budget"
    : budget.isZero()
      ? "on_track"
      : actual.div(budget).greaterThanOrEqualTo("0.8")
        ? "near_limit"
        : "on_track";

  return {
    budgetAmount: rounded(budget, currencyCode),
    actualAmount: rounded(actual, currencyCode),
    pendingAmount: pending === null ? null : rounded(pending, currencyCode),
    remainingAmount: rounded(remaining, currencyCode),
    utilizationPercent: utilization,
    status
  };
}
