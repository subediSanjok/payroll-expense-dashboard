import Decimal from "decimal.js";
import type { BudgetAnalysis, Expense, PayrollPeriod } from "./types";

export type FinancialInsight = {
  id: string;
  severity: "high" | "medium" | "info";
  title: string;
  description: string;
  href: string;
};

export type FinancialIntelligence = {
  budgetRisks: number;
  pendingApprovals: number;
  duplicateGroups: number;
  unusualExpenses: number;
  insights: FinancialInsight[];
};

function median(values: Decimal[]) {
  const sorted = [...values].sort((a, b) => a.comparedTo(b));
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : sorted[middle - 1].plus(sorted[middle]).div(2);
}

function duplicateKey(expense: Expense) {
  let amount: string;
  try {
    amount = new Decimal(String(expense.amount)).toString();
  } catch {
    amount = String(expense.amount);
  }
  return [
    expense.date.slice(0, 10),
    expense.title.trim().toLocaleLowerCase(),
    amount,
    (expense.currencyCode ?? "USD").trim().toUpperCase(),
    expense.employeeId ?? "unassigned"
  ].join("|");
}

export function buildFinancialIntelligence(
  expenses: Expense[],
  budgetAnalysis: BudgetAnalysis | null,
  payrollPeriods: PayrollPeriod[],
  periodMonth: string
): FinancialIntelligence {
  const periodExpenses = expenses.filter(expense =>
    expense.date.slice(0, 7) === periodMonth && expense.status !== "Rejected"
  );
  const duplicates = new Map<string, Expense[]>();
  for (const expense of periodExpenses) {
    const key = duplicateKey(expense);
    duplicates.set(key, [...(duplicates.get(key) ?? []), expense]);
  }
  const duplicateGroups = [...duplicates.values()].filter(group => group.length > 1);
  const pendingExpenses = expenses.filter(expense =>
    expense.date.slice(0, 7) === periodMonth && expense.status === "Pending"
  ).length;
  const pendingPayroll = payrollPeriods.filter(period =>
    period.status === "pending_approval" && period.startDate.slice(0, 7) <= periodMonth
      && period.endDate.slice(0, 7) >= periodMonth
  ).length;

  const budgetIssues = budgetAnalysis?.items.filter(item =>
    ["over_budget", "near_limit", "rate_required", "unbudgeted"].includes(item.status)
  ) ?? [];
  const historyStart = new Date(`${periodMonth}-01T00:00:00.000Z`);
  historyStart.setUTCMonth(historyStart.getUTCMonth() - 12);
  const historyStartMonth = historyStart.toISOString().slice(0, 7);
  const historyByCategoryCurrency = new Map<string, Decimal[]>();
  for (const item of expenses) {
    const itemMonth = item.date.slice(0, 7);
    if (item.status !== "Approved" || itemMonth < historyStartMonth || itemMonth >= periodMonth) continue;
    const key = `${item.category.toLocaleLowerCase()}|${(item.currencyCode ?? "USD").trim().toUpperCase()}`;
    let value: Decimal;
    try {
      value = new Decimal(String(item.amount));
    } catch {
      continue;
    }
    if (value.isFinite() && value.gt(0)) {
      const amounts = historyByCategoryCurrency.get(key) ?? [];
      amounts.push(value);
      historyByCategoryCurrency.set(key, amounts);
    }
  }
  const outliers = periodExpenses.filter(expense => {
    if (expense.status !== "Approved") return false;
    let amount: Decimal;
    try {
      amount = new Decimal(String(expense.amount));
    } catch {
      return false;
    }
    if (!amount.isFinite() || amount.lte(0)) return false;
    const currency = (expense.currencyCode ?? "USD").trim().toUpperCase();
    const historicalAmounts = historyByCategoryCurrency.get(
      `${expense.category.toLocaleLowerCase()}|${currency}`
    ) ?? [];
    return historicalAmounts.length >= 3 && amount.gt(median(historicalAmounts).mul(3));
  });

  const insights: FinancialInsight[] = [];
  for (const issue of budgetIssues.slice(0, 3)) {
    const detail = issue.status === "rate_required"
      ? "A dated exchange rate is missing, so converted spend cannot be confirmed."
      : issue.status === "unbudgeted"
        ? "Approved spend has no matching budget for this category."
        : issue.status === "over_budget"
          ? `Actual spend has exceeded the ${issue.currencyCode} budget.`
          : `Budget utilization is approaching the limit${issue.utilizationPercent ? ` (${issue.utilizationPercent}%)` : ""}.`;
    insights.push({
      id: `budget:${issue.id}`,
      severity: issue.status === "over_budget" || issue.status === "rate_required" ? "high" : "medium",
      title: `${issue.category}: ${issue.status.replace("_", " ")}`,
      description: detail,
      href: "/budgets"
    });
  }
  for (const group of duplicateGroups.slice(0, 2)) {
    insights.push({
      id: `duplicate:${duplicateKey(group[0])}`,
      severity: "high",
      title: "Possible duplicate expenses",
      description: `${group.length} claims match on date, description, amount, currency, and employee. Review before approval.`,
      href: "/expenses"
    });
  }
  for (const expense of outliers.slice(0, 2)) {
    insights.push({
      id: `outlier:${expense.id}`,
      severity: "medium",
      title: `Unusual ${expense.category.toLocaleLowerCase()} expense`,
      description: `This approved claim is more than 3× the category median for the previous 12 months (${expense.currencyCode ?? "USD"}).`,
      href: "/expenses"
    });
  }
  if (pendingExpenses + pendingPayroll > 0) {
    insights.push({
      id: "pending-approvals",
      severity: "info",
      title: "Approvals need attention",
      description: `${pendingExpenses} expense claim${pendingExpenses === 1 ? "" : "s"} and ${pendingPayroll} payroll period${pendingPayroll === 1 ? "" : "s"} are awaiting review.`,
      href: pendingExpenses ? "/expenses" : "/payroll"
    });
  }

  return {
    budgetRisks: budgetIssues.length,
    pendingApprovals: pendingExpenses + pendingPayroll,
    duplicateGroups: duplicateGroups.length,
    unusualExpenses: outliers.length,
    insights: insights.slice(0, 5)
  };
}
