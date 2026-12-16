import Decimal from "decimal.js";
import type { ReportingPeriod } from "./app/ReportingPeriodContext";
import type { MoneyValue } from "./types";

export function isInReportingPeriod(date: string, period: ReportingPeriod) {
  return period === "all" || date.slice(0, 7) === period;
}

export function reportingPeriodLabel(period: ReportingPeriod) {
  if (period === "all") return "All recorded time";
  const [year, month] = period.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" })
    .format(new Date(year, month - 1, 1));
}

export function sumMoney(amounts: MoneyValue[]) {
  return amounts.reduce((sum, amount) => sum.plus(String(amount)), new Decimal(0)).toString();
}

export function formatCurrency(amount: MoneyValue, currency = "USD") {
  const formatter = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency
  });
  const decimalAmount = new Decimal(String(amount));
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  const fixed = decimalAmount.abs().toDecimalPlaces(digits, Decimal.ROUND_HALF_UP).toFixed(digits);
  const [whole, fraction = ""] = fixed.split(".");
  const groupedWhole = BigInt(whole).toLocaleString("en-US");
  return formatter.formatToParts(decimalAmount.isNegative() ? -1 : 1).map(part => {
    if (part.type === "integer") return groupedWhole;
    if (part.type === "fraction") return fraction;
    if (part.type === "decimal") return digits > 0 ? part.value : "";
    if (part.type === "group") return "";
    return part.value;
  }).join("");
}
