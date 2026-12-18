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
  taxTreatment?: "taxable" | "non_taxable" | "exempt" | "statutory_employee" | "statutory_employer";
  payrollCategory?: "base_salary" | "allowance" | "overtime" | "bonus" | "deduction" | "employer_contribution" | "adjustment" | "final_settlement";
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
  taxableEarnings?: number | string;
  nonTaxableEarnings?: number | string;
  overtimeEarnings?: number | string;
  bonusEarnings?: number | string;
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

export type AccountingOverview = {
  companyCount: number;
  ledgerCount: number;
  activeMappingCount: number;
  costCentreCount: number;
  openPeriodCount: number;
};

export type AccountingCompany = {
  id: string;
  legalEntityId: string;
  legalEntityName: string | null;
  tallyCompanyName: string;
  externalCompanyId: string | null;
  currencyCode: string;
  identityStatus: "unverified" | "verified" | "disabled";
  connectionStatus: "unconfigured" | "disconnected" | "healthy" | "offline" | "revoked";
  createdAt: string;
};

export type AccountingLedger = {
  id: string;
  accountingCompanyId: string;
  ledgerName: string;
  parentGroup: string | null;
  verificationStatus: "unverified" | "verified" | "inactive";
  importedAt: string | null;
};

export type GeneralLedgerAccountGroup = {
  id: string;
  legalEntityId: string;
  parentGroupId: string | null;
  code: string;
  name: string;
  accountType: "asset" | "liability" | "equity" | "income" | "expense";
  status: "active" | "inactive";
};

export type GeneralLedgerAccount = {
  id: string;
  legalEntityId: string;
  accountGroupId: string;
  groupName: string | null;
  code: string;
  name: string;
  accountType: GeneralLedgerAccountGroup["accountType"];
  status: "active" | "inactive";
};

export type GeneralLedgerJournal = {
  id: string;
  legalEntityId: string;
  accountingPeriodId: string;
  journalNumber: string | null;
  sourceType: "manual" | "payroll" | "expense" | "reversal";
  sourceRecordId: string | null;
  accountingDate: string;
  currencyCode: string;
  narration: string;
  status: "draft" | "pending_review" | "approved" | "posted";
  createdByUserId: string;
  approvedByUserId: string | null;
  postedByUserId: string | null;
  postedAt: string | null;
  debitTotal: string;
  creditTotal: string;
  lines: Array<{
    accountId: string;
    accountCode: string;
    accountName: string;
    description: string;
    debitAmount: string;
    creditAmount: string;
  }>;
};

export type GeneralLedgerJournalDraft = {
  legalEntityId: string;
  accountingPeriodId: string;
  accountingDate: string;
  narration: string;
  lines: Array<{
    accountId: string;
    description: string;
    debitAmount: string;
    creditAmount: string;
  }>;
};

export type AccountingPeriod = {
  id: string;
  legalEntityId: string;
  legalEntityName: string | null;
  name: string;
  startDate: string;
  endDate: string;
  status: "open" | "locked";
  lockedAt: string | null;
};

export type TrialBalance = {
  legalEntityId: string;
  currencyCode: string;
  from: string;
  to: string;
  accounts: Array<{
    accountId: string;
    code: string;
    name: string;
    accountType: GeneralLedgerAccountGroup["accountType"];
    debitTotal: string;
    creditTotal: string;
  }>;
  debitTotal: string;
  creditTotal: string;
};

export type AccountingCostCentre = {
  id: string;
  legalEntityId: string;
  legalEntityName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  code: string;
  name: string;
  status: "active" | "inactive";
  createdAt: string;
};

export type LedgerMapping = {
  id: string;
  accountingCompanyId: string;
  legalEntityId: string;
  sourceCode: string;
  accountingLedgerId: string;
  ledgerName: string | null;
  departmentId: string | null;
  costCentreId: string | null;
  mappingVersion: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: "draft" | "active" | "superseded" | "inactive";
  verificationStatus: "unverified" | "verified" | "inactive";
  createdAt: string;
};

export type AccountingMappingValidation = {
  valid: boolean;
  issues: string[];
  mapping: LedgerMapping;
};