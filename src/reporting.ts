import type { ReportingPeriod } from "./app/ReportingPeriodContext";

export function isInReportingPeriod(date: string, period: ReportingPeriod) {
  return period === "all" || date.slice(0, 7) === period;
}

export function reportingPeriodLabel(period: ReportingPeriod) {
  if (period === "all") return "All recorded time";
  const [year, month] = period.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" })
    .format(new Date(year, month - 1, 1));
}

export function formatCurrency(amount: number, currency = "USD") {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: 2
  }).format(amount);
}
