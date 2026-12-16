export type PayrollFrequency = "monthly" | "semi_monthly" | "biweekly" | "weekly" | "custom";
export type CompensationFrequency = "monthly" | "one_time";
export type CompensationType = "earning" | "deduction" | "employer_contribution";
export type CalculationMethod = "fixed" | "percentage";

export type CompensationInput = {
  id: string;
  code: string;
  name: string;
  componentType: CompensationType;
  calculationMethod: CalculationMethod;
  amount: number;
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
};

export type PayrollWindow = {
  startDate: string;
  endDate: string;
  frequency: PayrollFrequency;
};

export type CalculatedComponent = CompensationInput & { calculatedAmount: number };

export type PayrollCalculation = {
  grossEarnings: number;
  totalDeductions: number;
  employerContributions: number;
  netAmount: number;
  components: CalculatedComponent[];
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
    case "monthly": return 1;
    case "semi_monthly": return 0.5;
    case "biweekly": return 12 / 26;
    case "weekly": return 12 / 52;
    case "custom": return daysBetweenInclusive(window.startDate, window.endDate) * 12 / 365;
  }
}

function activePeriodRatio(component: CompensationInput, window: PayrollWindow) {
  const activeStart = component.effectiveFrom > window.startDate ? component.effectiveFrom : window.startDate;
  const activeEnd = component.effectiveTo && component.effectiveTo < window.endDate
    ? component.effectiveTo
    : window.endDate;
  return daysBetweenInclusive(activeStart, activeEnd) / daysBetweenInclusive(window.startDate, window.endDate);
}

function currencyDigits(currencyCode: string) {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: currencyCode }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    throw new PayrollConfigurationError(`Unsupported currency code: ${currencyCode}`);
  }
}

function roundCurrency(amount: number, currencyCode: string) {
  const digits = currencyDigits(currencyCode);
  const factor = 10 ** digits;
  return Math.round((amount + Number.EPSILON) * factor) / factor;
}

function isEffective(component: CompensationInput, window: PayrollWindow) {
  return component.effectiveFrom <= window.endDate &&
    (component.effectiveTo === null || component.effectiveTo >= window.startDate);
}

function amountFor(
  component: CompensationInput,
  window: PayrollWindow,
  baseSalary: number,
  grossEarnings: number
) {
  if (component.frequency === "one_time") {
    if (component.effectiveFrom < window.startDate || component.effectiveFrom > window.endDate) return 0;
    return component.amount;
  }
  if (component.calculationMethod === "fixed") {
    return component.amount * periodFactor(window) * activePeriodRatio(component, window);
  }
  const basis = component.percentageBasis === "base_salary" ? baseSalary : grossEarnings;
  return basis * component.amount / 100 * activePeriodRatio(component, window);
}

export function calculatePayroll(
  compensation: CompensationInput[],
  baseSalary: number,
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
    ? amountFor(baseComponent, window, baseSalary, 0)
    : roundCurrency(baseSalary * periodFactor(window), currencyCode);

  const earnings = active.filter(component => component.componentType === "earning" && component.code !== "BASE_SALARY");
  const earningAmounts = new Map<string, number>();
  let fixedGross = periodBaseSalary;
  for (const component of earnings.filter(item => item.calculationMethod === "fixed")) {
    const amount = amountFor(component, window, periodBaseSalary, fixedGross);
    earningAmounts.set(component.id, amount);
    fixedGross += amount;
  }
  let grossEarnings = fixedGross;
  for (const component of earnings.filter(item => item.calculationMethod === "percentage")) {
    const amount = amountFor(component, window, periodBaseSalary, fixedGross);
    earningAmounts.set(component.id, amount);
    grossEarnings += amount;
  }
  grossEarnings = roundCurrency(grossEarnings, currencyCode);

  const calculatedComponents: CalculatedComponent[] = [];
  if (baseComponent) {
    calculatedComponents.push({ ...baseComponent, calculatedAmount: roundCurrency(periodBaseSalary, currencyCode) });
  }
  for (const component of earnings) {
    calculatedComponents.push({
      ...component,
      calculatedAmount: roundCurrency(earningAmounts.get(component.id) ?? 0, currencyCode)
    });
  }

  const deductions = active.filter(component => component.componentType === "deduction");
  let totalDeductions = 0;
  for (const component of deductions.filter(item => item.calculationMethod === "fixed")) {
    totalDeductions += amountFor(component, window, periodBaseSalary, grossEarnings);
  }
  for (const component of deductions.filter(item => item.calculationMethod === "percentage")) {
    totalDeductions += amountFor(component, window, periodBaseSalary, grossEarnings);
  }
  for (const component of deductions) {
    calculatedComponents.push({
      ...component,
      calculatedAmount: roundCurrency(amountFor(component, window, periodBaseSalary, grossEarnings), currencyCode)
    });
  }
  totalDeductions = roundCurrency(totalDeductions, currencyCode);

  const contributions = active.filter(component => component.componentType === "employer_contribution");
  let employerContributions = 0;
  for (const component of contributions) {
    const calculatedAmount = roundCurrency(amountFor(component, window, periodBaseSalary, grossEarnings), currencyCode);
    employerContributions += calculatedAmount;
    calculatedComponents.push({ ...component, calculatedAmount });
  }
  employerContributions = roundCurrency(employerContributions, currencyCode);

  const netAmount = roundCurrency(grossEarnings - totalDeductions, currencyCode);
  if (netAmount < 0) {
    throw new PayrollConfigurationError("Configured deductions exceed gross earnings. Review the compensation components before calculating this period.");
  }

  return {
    grossEarnings,
    totalDeductions,
    employerContributions,
    netAmount,
    components: calculatedComponents
  };
}
