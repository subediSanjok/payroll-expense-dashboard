export type MoneyValue = number | string;

export type Employee = {
  id: string; name: string; role: string; initials: string;
  salary: number | string; status: "Paid" | "Pending"; department: string;
  countryCode?: string | null;
  legalEntityId?: string | null;
  legalEntityName?: string | null;
  departmentId?: string | null;
  employmentStatus?: "active" | "inactive";
  salaryCurrency?: string;
  startDate?: string | null;
  endDate?: string | null;
  salaryEffectiveFrom?: string;
};
export type Expense = {
  id: string; title: string; category: string; date: string;
  amount: number | string; currencyCode?: string; status: "Approved" | "Pending" | "Rejected";
  employeeId?: string | null; employeeName?: string | null;
  legalEntityId?: string | null; legalEntityName?: string | null;
  departmentId?: string | null; departmentName?: string | null;
  review?: ExpenseReview | null;
};
export type ExpenseReview = {
  action: "approved" | "rejected";
  reviewerName: string;
  comment: string | null;
  reviewedAt: string;
};
export type ExpenseDecision = "Approved" | "Rejected";
export type ExpenseBudget = {
  id: string;
  periodMonth: string;
  category: string;
  legalEntityId: string | null;
  legalEntityName: string | null;
  amount: string;
  currencyCode: string;
  createdBy: string | null;
  createdAt: string;
};
export type BudgetAnalysisItem = Omit<ExpenseBudget, "amount"> & {
  amount: string | null;
  budgetAmount: string | null;
  actualAmount: string | null;
  pendingAmount: string | null;
  remainingAmount: string | null;
  utilizationPercent: string | null;
  status: "on_track" | "near_limit" | "over_budget" | "rate_required" | "unbudgeted";
  actualMissingCount: number;
  pendingMissingCount: number;
  actualRateTypes: string[];
  pendingRateTypes: string[];
  actualRateSources: string[];
  pendingRateSources: string[];
  unbudgeted: boolean;
};
export type BudgetAnalysis = {
  periodMonth: string;
  reportingCurrency: string;
  items: BudgetAnalysisItem[];
};

export type LegalEntity = {
  id: string;
  name: string;
  countryCode: string;
  currencyCode: string;
  timezone: string;
};

export type Department = {
  id: string;
  name: string;
  legalEntityId: string | null;
  legalEntityName: string | null;
};

export type CompensationFrequency = "monthly" | "one_time";
export type CompensationComponent = {
  id: string;
  employeeId: string;
  code: string;
  name: string;
  componentType: "earning" | "deduction" | "employer_contribution";
  calculationMethod: "fixed" | "percentage";
  amount: number | string;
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

export type PayrollFrequency = "monthly" | "semi_monthly" | "biweekly" | "weekly" | "custom";
export type PayrollStatus = "draft" | "pending_approval" | "approved" | "rejected";
export type PayrollApproval = {
  id: string;
  action: "submitted" | "approved" | "rejected";
  actorName: string;
  comment: string | null;
  createdAt: string;
  identityVerified: boolean;
};
export type PayrollItemComponent = {
  id: string;
  code: string;
  name: string;
  componentType: "earning" | "deduction" | "employer_contribution";
  configuredAmount: number | string;
  calculatedAmount: number | string;
  currencyCode: string;
  isStatutory: boolean;
  sourceUrl: string | null;
  sourceVerifiedOn: string | null;
  reviewedBy: string | null;
};
export type PayrollItem = {
  id: string;
  employeeId: string;
  employeeName: string;
  countryCode: string | null;
  currencyCode: string;
  grossEarnings: number | string;
  totalDeductions: number | string;
  employerContributions: number | string;
  netAmount: number | string;
  components: PayrollItemComponent[];
};
export type PayrollPeriod = {
  id: string;
  legalEntityId: string;
  legalEntityName: string;
  countryCode: string | null;
  currencyCode: string | null;
  name: string;
  frequency: PayrollFrequency;
  startDate: string;
  endDate: string;
  payDate: string;
  status: PayrollStatus;
  createdBy: string | null;
  submittedAt: string | null;
  decisionAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
  items?: PayrollItem[];
  approvals?: PayrollApproval[];
  employeeCount?: number;
  grossTotal?: number | string;
  deductionsTotal?: number | string;
  netTotal?: number | string;
};

export type ExchangeRate = {
  id: string;
  fromCurrency: string;
  toCurrency: string;
  rate: string;
  effectiveFrom: string;
  rateType: "demo" | "verified";
  sourceName: string;
  sourceUrl: string | null;
  notes: string | null;
  createdAt: string;
};

export type ReportingConversion = {
  id: string;
  amount: string | null;
  currencyCode: string;
  rate: string | null;
  rateType: "demo" | "verified" | "identity" | null;
  effectiveFrom: string | null;
  sources: string[];
};