import { Decimal } from "decimal.js";

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export type PayrollFrequency = "monthly" | "semi_monthly" | "biweekly" | "weekly" | "custom";
export type CompensationFrequency = "monthly" | "one_time";
export type CompensationType = "earning" | "deduction" | "employer_contribution";
export type CalculationMethod = "fixed" | "percentage";
export type MoneyValue = number | string;
export type TaxTreatment = "taxable" | "non_taxable" | "exempt" | "statutory_employee" | "statutory_employer";
export type PayrollCategory =
  | "base_salary"
  | "allowance"
  | "overtime"
  | "bonus"
  | "deduction"
  | "employer_contribution"
  | "adjustment"
  | "final_settlement";

export type CompensationInput = {
  id: string;
  code: string;
  name: string;
  componentType: CompensationType;
  calculationMethod: CalculationMethod;
  amount: MoneyValue;
  percentageBasis: "base_salary" | "gross_earnings" | null;
  currencyCode: string;
  frequency: CompensationFrequency;
  effectiveFrom: string;
  effectiveTo: string | null;
  isStatutory: boolean;
  jurisdictionCode: string | null;
  sourceUrl: string | null;
  sourceVerifiedOn: string | null;
  reviewedBy: string | null;
  status: "draft" | "reviewed" | "inactive";
  taxTreatment?: TaxTreatment;
  payrollCategory?: PayrollCategory;
};

export type PayrollWindow = {
  startDate: string;
  endDate: string;
  frequency: PayrollFrequency;
};

export type CalculatedComponent = CompensationInput & { calculatedAmount: string };

export type PayrollCalculation = {
  grossEarnings: string;
  totalDeductions: string;
  employerContributions: string;
  netAmount: string;
  components: CalculatedComponent[];
  taxableEarnings: string;
  nonTaxableEarnings: string;
  overtimeEarnings: string;
  bonusEarnings: string;
};

export type PayrollAdjustmentInput = {
  adjustmentType: "earning" | "deduction";
  amount: MoneyValue;
};

export type FinalSettlementInput = {
  unusedLeaveAmount: MoneyValue;
  noticePayAmount: MoneyValue;
  gratuityAmount: MoneyValue;
  providentFundAmount: MoneyValue;
  deductionsAmount: MoneyValue;
};

export class PayrollConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayrollConfigurationError";
  }
}

function daysBetweenInclusive(startDate: string, endDate: string) {
  const start = Date.parse(`${startDate}T00:00:00.000Z`);
  const end = Date.parse(`${endDate}T00:00:00.000Z`);
  return Math.floor((end - start) / 86_400_000) + 1;
}

function periodFactor(window: PayrollWindow) {
  switch (window.frequency) {
    case "monthly": return new Decimal(1);
    case "semi_monthly": return new Decimal(0.5);
    case "biweekly": return new Decimal(12).div(26);
    case "weekly": return new Decimal(12).div(52);
    case "custom":
      return new Decimal(daysBetweenInclusive(window.startDate, window.endDate)).mul(12).div(365);
  }
}

function activePeriodRatio(component: CompensationInput, window: PayrollWindow) {
  const activeStart = component.effectiveFrom > window.startDate ? component.effectiveFrom : window.startDate;
  const activeEnd = component.effectiveTo && component.effectiveTo < window.endDate
    ? component.effectiveTo
    : window.endDate;
  return new Decimal(daysBetweenInclusive(activeStart, activeEnd))
    .div(daysBetweenInclusive(window.startDate, window.endDate));
}

function currencyDigits(currencyCode: string) {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: currencyCode })
      .resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    throw new PayrollConfigurationError(`Unsupported currency code: ${currencyCode}`);
  }
}

function roundCurrency(amount: Decimal.Instance, currencyCode: string) {
  return amount.toDecimalPlaces(currencyDigits(currencyCode), Decimal.ROUND_HALF_UP);
}

function isEffective(component: CompensationInput, window: PayrollWindow) {
  return component.effectiveFrom <= window.endDate &&
    (component.effectiveTo === null || component.effectiveTo >= window.startDate);
}

function amountFor(
  component: CompensationInput,
  window: PayrollWindow,
  baseSalary: Decimal.Instance,
  grossEarnings: Decimal.Instance
) {
  if (component.frequency === "one_time") {
    if (component.effectiveFrom < window.startDate || component.effectiveFrom > window.endDate) return new Decimal(0);
    return new Decimal(component.amount);
  }
  if (component.calculationMethod === "fixed") {
    return new Decimal(component.amount)
      .mul(periodFactor(window))
      .mul(activePeriodRatio(component, window));
  }
  const basis = component.percentageBasis === "base_salary" ? baseSalary : grossEarnings;
  return basis.mul(component.amount).div(100).mul(activePeriodRatio(component, window));
}

export function calculatePayroll(
  compensation: CompensationInput[],
  baseSalary: MoneyValue,
  currencyCode: string,
  window: PayrollWindow
): PayrollCalculation {
  const active = compensation.filter(component => component.status !== "inactive" && isEffective(component, window));
  for (const component of active) {
    if (component.currencyCode !== currencyCode) {
      throw new PayrollConfigurationError(`${component.name} uses ${component.currencyCode}, but the legal entity payroll uses ${currencyCode}.`);
    }
    if (component.isStatutory && (
      component.status !== "reviewed" ||
      !component.jurisdictionCode ||
      !component.sourceUrl ||
      !component.sourceVerifiedOn ||
      !component.reviewedBy
    )) {
      throw new PayrollConfigurationError(`${component.name} is a statutory component and must have jurisdiction/source evidence and a local review before payroll calculation.`);
    }
    if (component.status !== "reviewed") {
      throw new PayrollConfigurationError(`${component.name} must be reviewed before payroll calculation.`);
    }
  }

  const baseComponent = active.find(component => component.code === "BASE_SALARY");
  const periodBaseSalary = baseComponent
    ? amountFor(baseComponent, window, new Decimal(baseSalary), new Decimal(0))
    : new Decimal(baseSalary).mul(periodFactor(window));

  const earnings = active.filter(component => component.componentType === "earning" && component.code !== "BASE_SALARY");
  const earningAmounts = new Map<string, Decimal>();
  let fixedGross = periodBaseSalary;
  for (const component of earnings.filter(item => item.calculationMethod === "fixed")) {
    const amount = amountFor(component, window, periodBaseSalary, fixedGross);
    earningAmounts.set(component.id, amount);
    fixedGross = fixedGross.plus(amount);
  }
  let grossEarnings = fixedGross;
  for (const component of earnings.filter(item => item.calculationMethod === "percentage")) {
    const amount = amountFor(component, window, periodBaseSalary, fixedGross);
    earningAmounts.set(component.id, amount);
    grossEarnings = grossEarnings.plus(amount);
  }
  grossEarnings = roundCurrency(grossEarnings, currencyCode);

  const calculatedComponents: CalculatedComponent[] = [];
  if (baseComponent) {
    calculatedComponents.push({
      ...baseComponent,
      calculatedAmount: roundCurrency(periodBaseSalary, currencyCode).toFixed(currencyDigits(currencyCode))
    });
  }
  for (const component of earnings) {
    calculatedComponents.push({
      ...component,
      calculatedAmount: roundCurrency(earningAmounts.get(component.id) ?? new Decimal(0), currencyCode)
        .toFixed(currencyDigits(currencyCode))
    });
  }

  const deductions = active.filter(component => component.componentType === "deduction");
  let totalDeductions = new Decimal(0);
  for (const component of deductions) {
    const amount = amountFor(component, window, periodBaseSalary, grossEarnings);
    totalDeductions = totalDeductions.plus(amount);
    calculatedComponents.push({
      ...component,
      calculatedAmount: roundCurrency(amount, currencyCode).toFixed(currencyDigits(currencyCode))
    });
  }
  totalDeductions = roundCurrency(totalDeductions, currencyCode);

  const contributions = active.filter(component => component.componentType === "employer_contribution");
  let employerContributions = new Decimal(0);
  for (const component of contributions) {
    const calculatedAmount = roundCurrency(amountFor(component, window, periodBaseSalary, grossEarnings), currencyCode);
    employerContributions = employerContributions.plus(calculatedAmount);
    calculatedComponents.push({
      ...component,
      calculatedAmount: calculatedAmount.toFixed(currencyDigits(currencyCode))
    });
  }
  employerContributions = roundCurrency(employerContributions, currencyCode);

  const netAmount = roundCurrency(grossEarnings.minus(totalDeductions), currencyCode);
  if (netAmount.isNegative()) {
    throw new PayrollConfigurationError("Configured deductions exceed gross earnings. Review the compensation components before calculating this period.");
  }

  let taxableEarnings = periodBaseSalary;
  let nonTaxableEarnings = new Decimal(0);
  let overtimeEarnings = new Decimal(0);
  let bonusEarnings = new Decimal(0);
  for (const component of earnings) {
    const amount = earningAmounts.get(component.id) ?? new Decimal(0);
    if (component.taxTreatment === "non_taxable" || component.taxTreatment === "exempt") {
      nonTaxableEarnings = nonTaxableEarnings.plus(amount);
    } else {
      taxableEarnings = taxableEarnings.plus(amount);
    }
    if (component.payrollCategory === "overtime") overtimeEarnings = overtimeEarnings.plus(amount);
    if (component.payrollCategory === "bonus") bonusEarnings = bonusEarnings.plus(amount);
  }

  const digits = currencyDigits(currencyCode);
  return {
    grossEarnings: grossEarnings.toFixed(digits),
    totalDeductions: totalDeductions.toFixed(digits),
    employerContributions: employerContributions.toFixed(digits),
    netAmount: netAmount.toFixed(digits),
    components: calculatedComponents,
    taxableEarnings: roundCurrency(taxableEarnings, currencyCode).toFixed(digits),
    nonTaxableEarnings: roundCurrency(nonTaxableEarnings, currencyCode).toFixed(digits),
    overtimeEarnings: roundCurrency(overtimeEarnings, currencyCode).toFixed(digits),
    bonusEarnings: roundCurrency(bonusEarnings, currencyCode).toFixed(digits)
  };
}

export function calculatePayrollAdjustment(
  adjustments: PayrollAdjustmentInput[],
  currencyCode: string
) {
  let earnings = new Decimal(0);
  let deductions = new Decimal(0);
  for (const adjustment of adjustments) {
    const amount = roundCurrency(new Decimal(adjustment.amount), currencyCode);
    if (adjustment.adjustmentType === "earning") earnings = earnings.plus(amount);
    else deductions = deductions.plus(amount);
  }
  return {
    earnings: roundCurrency(earnings, currencyCode).toFixed(currencyDigits(currencyCode)),
    deductions: roundCurrency(deductions, currencyCode).toFixed(currencyDigits(currencyCode)),
    net: roundCurrency(earnings.minus(deductions), currencyCode).toFixed(currencyDigits(currencyCode))
  };
}

export function calculateFinalSettlement(
  input: FinalSettlementInput,
  currencyCode: string
) {
  const gross = [
    input.unusedLeaveAmount,
    input.noticePayAmount,
    input.gratuityAmount,
    input.providentFundAmount
  ].reduce((total, amount) => total.plus(new Decimal(amount)), new Decimal(0));
  const deductions = new Decimal(input.deductionsAmount);
  const net = roundCurrency(gross.minus(deductions), currencyCode);
  if (net.isNegative()) {
    throw new PayrollConfigurationError("Final settlement deductions exceed settlement earnings.");
  }
  return {
    gross: roundCurrency(gross, currencyCode).toFixed(currencyDigits(currencyCode)),
    deductions: roundCurrency(deductions, currencyCode).toFixed(currencyDigits(currencyCode)),
    net: net.toFixed(currencyDigits(currencyCode))
  };
}
