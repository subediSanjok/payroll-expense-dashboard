import type {
  CompensationComponent,
  BudgetAnalysis,
  Department,
  ExpenseBudget,
  ExpenseDecision,
  Employee,
  Expense,
  ExchangeRate,
  LegalEntity,
  AccountingCompany,
  AccountingCostCentre,
  AccountingLedger,
  AccountingMappingValidation,
  AccountingOverview,
  AccountingPeriod,
  GeneralLedgerAccount,
  GeneralLedgerAccountGroup,
  GeneralLedgerJournal,
  GeneralLedgerJournalDraft,
  LedgerMapping,
  PayrollPeriod,
  ReportingConversion,
  TrialBalance
} from "./types";

export type AuthSession = {
  user: { id: string; email: string; displayName: string };
  workspaces: Array<{ id: string; name: string; role: string }>;
  selectedWorkspaceId: string;
  csrfToken: string;
  role: string;
  entityIds: string[];
  allEntities: boolean;
  expiresAt: string | null;
};

export type WorkspaceMember = {
  id: string;
  email: string;
  displayName: string;
  status: "active" | "disabled";
  role: string;
  employeeId: string | null;
  allEntities: boolean;
  entityIds: string[];
  createdAt: string;
};

const configuredApiUrl = typeof __API_URL__ === "undefined" ? "" : __API_URL__;
const API_URL = (configuredApiUrl || "http://localhost:3001").replace(/\/$/, "");
let activeCsrfToken: string | null = null;
let activeWorkspaceId: string | null = (() => {
  try {
    return sessionStorage.getItem("payday.workspaceId");
  } catch {
    return null;
  }
})();

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = new Headers(options?.headers);
  headers.set("Content-Type", "application/json");
  if (activeWorkspaceId) headers.set("X-Workspace-Id", activeWorkspaceId);
  if (activeCsrfToken && options?.method && !["GET", "HEAD", "OPTIONS"].includes(options.method.toUpperCase())) {
    headers.set("X-CSRF-Token", activeCsrfToken);
  }
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    credentials: "include",
    headers
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({ message: "Request failed" })) as { message?: string };
    throw new Error(body.message ?? "Request failed");
  }

  return response.json() as Promise<T>;
}

export function setApiSecurityContext(workspaceId: string | null, csrfToken: string | null) {
  activeWorkspaceId = workspaceId;
  activeCsrfToken = csrfToken;
  try {
    if (workspaceId) sessionStorage.setItem("payday.workspaceId", workspaceId);
    else sessionStorage.removeItem("payday.workspaceId");
  } catch {
    activeWorkspaceId = workspaceId;
  }
}

export const api = {
  getAuthSession: () => request<AuthSession>("/api/auth/session"),
  getMfaStatus: () => request<{ required: boolean; status: string; confirmedAt: string | null }>("/api/auth/mfa/status"),
  enrollMfa: () => request<{ id: string; status: string; secret: string; otpauthUri: string }>("/api/auth/mfa/enroll", {
    method: "POST", body: "{}"
  }),
  confirmMfa: (code: string) => request<{ required: boolean; status: string; confirmedAt: string }>("/api/auth/mfa/confirm", {
    method: "POST", body: JSON.stringify({ code })
  }),
  login: (email: string, password: string, mfaCode?: string) =>
    request<Pick<AuthSession, "user" | "workspaces" | "selectedWorkspaceId" | "csrfToken">>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password, mfaCode: mfaCode || null })
    }),
  bootstrapOwner: (input: { displayName: string; email: string; password: string; setupToken: string; workspaceName: string }) =>
    request<Pick<AuthSession, "user" | "workspaces" | "selectedWorkspaceId" | "csrfToken">>("/api/auth/bootstrap", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  acceptInvitation: (input: { token: string; password: string; displayName?: string }) =>
    request<Pick<AuthSession, "user" | "workspaces" | "selectedWorkspaceId" | "csrfToken">>("/api/auth/invitations/accept", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  completePasswordReset: (token: string, password: string) =>
    request<{ message: string }>("/api/auth/password-reset/complete", {
      method: "POST", body: JSON.stringify({ token, password })
    }),
  logout: () => request<{ message: string }>("/api/auth/logout", { method: "POST" }),
  getWorkspace: () => request<{ id: string; name: string; created_at: string }>("/api/auth/workspace"),
  updateWorkspace: (name: string) =>
    request<{ id: string; name: string; created_at: string }>("/api/auth/workspace", {
      method: "PATCH", body: JSON.stringify({ name })
    }),
  createWorkspace: (name: string) =>
    request<{ id: string; name: string; role: string }>("/api/auth/workspaces", {
      method: "POST", body: JSON.stringify({ name })
    }),
  getMembers: () => request<WorkspaceMember[]>("/api/auth/members"),
  createInvitation: (input: { email: string; role: string; allEntities: boolean; entityIds: string[]; employeeId?: string }) =>
    request<{ id: string; email: string; role: string; expiresAt: string; inviteUrl: string; token: string }>(
      "/api/auth/invitations", { method: "POST", body: JSON.stringify(input) }
    ),
  createPasswordReset: (userId: string) =>
    request<{ resetUrl: string; expiresAt: string }>(`/api/auth/members/${encodeURIComponent(userId)}/password-reset`, {
      method: "POST"
    }),
  updateMemberRole: (userId: string, input: { role: string; allEntities: boolean; entityIds: string[] }) =>
    request<{ message: string }>(`/api/auth/members/${encodeURIComponent(userId)}/role`, {
      method: "PATCH", body: JSON.stringify(input)
    }),
  getAuditEvents: (limit = 100) =>
    request<Array<Record<string, unknown>>>(`/api/auth/audit-events?limit=${encodeURIComponent(String(limit))}`),
  getEmployees: () => request<Employee[]>("/api/employees"),
  createEmployee: (employee: Employee) =>
    request<Employee>("/api/employees", { method: "POST", body: JSON.stringify(employee) }),
  updateEmployee: (id: string, employee: Omit<Employee, "id">) =>
    request<Employee>(`/api/employees/${id}`, { method: "PUT", body: JSON.stringify(employee) }),
  deleteEmployee: (id: string) =>
    request<{ message: string }>(`/api/employees/${id}`, { method: "DELETE" }),
  getLegalEntities: () => request<LegalEntity[]>("/api/legal-entities"),
  createLegalEntity: (entity: Omit<LegalEntity, "id">) =>
    request<LegalEntity>("/api/legal-entities", { method: "POST", body: JSON.stringify(entity) }),
  updateLegalEntity: (id: string, entity: Omit<LegalEntity, "id">) =>
    request<LegalEntity>(`/api/legal-entities/${id}`, { method: "PUT", body: JSON.stringify(entity) }),
  getDepartments: () => request<Department[]>("/api/departments"),
  createDepartment: (department: Pick<Department, "name" | "legalEntityId">) =>
    request<Department>("/api/departments", { method: "POST", body: JSON.stringify(department) }),
  getReportingCurrency: () => request<{ currencyCode: string }>("/api/reporting-currency"),
  updateReportingCurrency: (currencyCode: string) =>
    request<{ currencyCode: string }>("/api/reporting-currency", {
      method: "PUT", body: JSON.stringify({ currencyCode })
    }),
  getExchangeRates: () => request<ExchangeRate[]>("/api/exchange-rates"),
  createExchangeRate: (rate: Omit<ExchangeRate, "id" | "createdAt">) =>
    request<ExchangeRate>("/api/exchange-rates", { method: "POST", body: JSON.stringify(rate) }),
  convertForReporting: (items: Array<{ id: string; amount: number | string; currencyCode: string; effectiveDate: string }>) =>
    request<{ currencyCode: string; items: ReportingConversion[] }>("/api/reporting-conversions", {
      method: "POST", body: JSON.stringify({ items })
    }),
  getCompensationComponents: (employeeId: string) =>
    request<CompensationComponent[]>(`/api/employees/${employeeId}/compensation-components`),
  createCompensationComponent: (employeeId: string, component: Omit<CompensationComponent, "id" | "employeeId" | "reviewedBy" | "status">) =>
    request<CompensationComponent>(`/api/employees/${employeeId}/compensation-components`, {
      method: "POST", body: JSON.stringify(component)
    }),
  updateCompensationComponent: (id: string, component: Omit<CompensationComponent, "id" | "employeeId" | "reviewedBy" | "status">) =>
    request<CompensationComponent>(`/api/compensation-components/${id}`, {
      method: "PUT", body: JSON.stringify(component)
    }),
  reviewCompensationComponent: (id: string, reviewerName: string) =>
    request<CompensationComponent>(`/api/compensation-components/${id}/review`, {
      method: "POST", body: JSON.stringify({ reviewerName })
    }),
  deleteCompensationComponent: (id: string) =>
    request<{ message: string }>(`/api/compensation-components/${id}`, { method: "DELETE" }),
  getPayrollPeriods: () => request<PayrollPeriod[]>("/api/payroll/periods"),
  getPayrollPeriod: (id: string) => request<PayrollPeriod>(`/api/payroll/periods/${id}`),
  createPayrollPeriod: (period: Pick<PayrollPeriod, "legalEntityId" | "name" | "frequency" | "startDate" | "endDate" | "payDate">) =>
    request<PayrollPeriod>("/api/payroll/periods", { method: "POST", body: JSON.stringify(period) }),
  calculatePayrollPeriod: (id: string) =>
    request<PayrollPeriod>(`/api/payroll/periods/${id}/calculate`, { method: "POST" }),
  createPayrollAdjustment: (id: string, adjustment: {
    employeeId: string; code: string; name: string; adjustmentType: "earning" | "deduction";
    amount: number | string; reason: string; effectiveDate: string;
  }) => request<Record<string, unknown>>(`/api/payroll/periods/${id}/adjustments`, {
    method: "POST", body: JSON.stringify(adjustment)
  }),
  createPayrollFinalSettlement: (id: string, settlement: {
    employeeId: string; separationDate: string; reason: string;
    unusedLeaveAmount: number | string; noticePayAmount: number | string;
    gratuityAmount: number | string; providentFundAmount: number | string;
    deductionsAmount: number | string;
  }) => request<Record<string, unknown>>(`/api/payroll/periods/${id}/final-settlements`, {
    method: "POST", body: JSON.stringify(settlement)
  }),
  preparePayrollBatch: (periodId: string) =>
    request<Record<string, unknown>>(`/api/payroll/periods/${periodId}/prepare-batch`, { method: "POST" }),
  lockPayrollBatch: (batchId: string) =>
    request<Record<string, unknown>>(`/api/payroll/batches/${batchId}/lock`, { method: "POST" }),
  submitPayrollBatch: (batchId: string) =>
    request<Record<string, unknown>>(`/api/payroll/batches/${batchId}/submit`, { method: "POST" }),
  approvePayrollBatch: (batchId: string, comment?: string) =>
    request<Record<string, unknown>>(`/api/payroll/batches/${batchId}/approve`, {
      method: "POST", body: JSON.stringify({ comment })
    }),
  rejectPayrollBatch: (batchId: string, reason: string) =>
    request<Record<string, unknown>>(`/api/payroll/batches/${batchId}/reject`, {
      method: "POST", body: JSON.stringify({ reason })
    }),
  generateSandboxPaymentFile: (batchId: string) =>
    request<{ file: Record<string, unknown>; content: string }>(`/api/payroll/batches/${batchId}/payment-file/sandbox`, {
      method: "POST"
    }),
  getCountryModules: () => request<Array<Record<string, unknown>>>("/api/country-modules"),
  submitPayrollPeriod: (id: string, actorName: string, comment?: string) =>
    request<PayrollPeriod>(`/api/payroll/periods/${id}/submit`, {
      method: "POST", body: JSON.stringify({ actorName, comment })
    }),
  approvePayrollPeriod: (id: string, actorName: string, comment?: string) =>
    request<PayrollPeriod>(`/api/payroll/periods/${id}/approve`, {
      method: "POST", body: JSON.stringify({ actorName, comment })
    }),
  rejectPayrollPeriod: (id: string, actorName: string, comment: string) =>
    request<PayrollPeriod>(`/api/payroll/periods/${id}/reject`, {
      method: "POST", body: JSON.stringify({ actorName, comment })
    }),
  getPayrollHistory: () => request<PayrollPeriod[]>("/api/payroll/history"),
  getExpenses: () => request<Expense[]>("/api/expenses"),
  createExpense: (expense: Expense) =>
    request<Expense>("/api/expenses", { method: "POST", body: JSON.stringify(expense) }),
  updateExpense: (id: string, expense: Omit<Expense, "id" | "employeeName">) =>
    request<Expense>(`/api/expenses/${id}`, { method: "PUT", body: JSON.stringify(expense) }),
  deleteExpense: (id: string) =>
    request<{ message: string }>(`/api/expenses/${id}`, { method: "DELETE" }),
  decideExpense: (id: string, decision: ExpenseDecision, reviewerName: string, comment: string) =>
    request<Expense>(`/api/expenses/${id}/decision`, {
      method: "POST",
      body: JSON.stringify({ decision, reviewerName, comment })
    }),
  getBudgets: (periodMonth: string, legalEntityId?: string) =>
    request<ExpenseBudget[]>(`/api/budgets?month=${encodeURIComponent(periodMonth)}${legalEntityId ? `&legalEntityId=${encodeURIComponent(legalEntityId)}` : ""}`),
  createBudget: (budget: Pick<ExpenseBudget, "periodMonth" | "category" | "legalEntityId" | "amount" | "currencyCode" | "createdBy">) =>
    request<ExpenseBudget>("/api/budgets", { method: "POST", body: JSON.stringify(budget) }),
  updateBudget: (id: string, budget: Pick<ExpenseBudget, "periodMonth" | "category" | "legalEntityId" | "amount" | "currencyCode">) =>
    request<ExpenseBudget>(`/api/budgets/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(budget) }),
  deleteBudget: (id: string) =>
    request<{ message: string }>(`/api/budgets/${encodeURIComponent(id)}`, { method: "DELETE" }),
  getBudgetAnalysis: (periodMonth: string, legalEntityId?: string) =>
    request<BudgetAnalysis>(`/api/budgets/analysis?month=${encodeURIComponent(periodMonth)}${legalEntityId ? `&legalEntityId=${encodeURIComponent(legalEntityId)}` : ""}`),
  getAccountingOverview: () => request<AccountingOverview>("/api/accounting/overview"),
  getAccountingCompanies: () => request<AccountingCompany[]>("/api/accounting/companies"),
  createAccountingCompany: (input: {
    legalEntityId: string; tallyCompanyName: string; externalCompanyId?: string | null;
  }) => request<AccountingCompany>("/api/accounting/companies", {
    method: "POST", body: JSON.stringify(input)
  }),
  getAccountingLedgers: (companyId: string) =>
    request<AccountingLedger[]>(`/api/accounting/companies/${encodeURIComponent(companyId)}/ledgers`),
  getLedgerMappings: (companyId?: string) =>
    request<LedgerMapping[]>(`/api/accounting/mappings${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ""}`),
  createLedgerMapping: (input: {
    accountingCompanyId: string; accountingLedgerId: string; sourceCode: string;
    departmentId?: string | null; costCentreId?: string | null; effectiveFrom: string;
  }) => request<LedgerMapping>("/api/accounting/mappings", {
    method: "POST", body: JSON.stringify(input)
  }),
  validateLedgerMapping: (id: string) =>
    request<AccountingMappingValidation>(`/api/accounting/mappings/${encodeURIComponent(id)}/validate`, {
      method: "POST", body: "{}"
    }),
  activateLedgerMapping: (id: string) =>
    request<LedgerMapping>(`/api/accounting/mappings/${encodeURIComponent(id)}/activate`, {
      method: "POST", body: "{}"
    }),
  getAccountingCostCentres: (legalEntityId?: string) =>
    request<AccountingCostCentre[]>(`/api/accounting/cost-centres${legalEntityId ? `?legalEntityId=${encodeURIComponent(legalEntityId)}` : ""}`),
  createAccountingCostCentre: (input: {
    legalEntityId: string; departmentId?: string | null; code: string; name: string;
  }) => request<AccountingCostCentre>("/api/accounting/cost-centres", {
    method: "POST", body: JSON.stringify(input)
  }),
  getAccountingPeriods: (legalEntityId?: string) =>
    request<AccountingPeriod[]>(`/api/accounting/periods${legalEntityId ? `?legalEntityId=${encodeURIComponent(legalEntityId)}` : ""}`),
  createAccountingPeriod: (input: Pick<AccountingPeriod, "legalEntityId" | "name" | "startDate" | "endDate">) =>
    request<AccountingPeriod>("/api/accounting/periods", { method: "POST", body: JSON.stringify(input) }),
  updateAccountingPeriod: (id: string, input: Pick<AccountingPeriod, "legalEntityId" | "name" | "startDate" | "endDate">) =>
    request<AccountingPeriod>(`/api/accounting/periods/${encodeURIComponent(id)}`, {
      method: "PUT", body: JSON.stringify(input)
    }),
  deleteAccountingPeriod: (id: string) =>
    request<{ deleted: boolean }>(`/api/accounting/periods/${encodeURIComponent(id)}`, { method: "DELETE" }),
  getGeneralLedgerAccountGroups: (legalEntityId: string) =>
    request<GeneralLedgerAccountGroup[]>(`/api/accounting/general-ledger/account-groups?legalEntityId=${encodeURIComponent(legalEntityId)}`),
  createGeneralLedgerAccountGroup: (input: {
    legalEntityId: string; parentGroupId?: string | null; code: string; name: string;
    accountType: GeneralLedgerAccountGroup["accountType"];
  }) => request<GeneralLedgerAccountGroup>("/api/accounting/general-ledger/account-groups", {
    method: "POST", body: JSON.stringify(input)
  }),
  updateGeneralLedgerAccountGroup: (id: string, input: {
    legalEntityId: string; parentGroupId?: string | null; code: string; name: string;
    accountType: GeneralLedgerAccountGroup["accountType"];
  }) => request<GeneralLedgerAccountGroup>(`/api/accounting/general-ledger/account-groups/${encodeURIComponent(id)}`, {
    method: "PUT", body: JSON.stringify(input)
  }),
  deleteGeneralLedgerAccountGroup: (id: string) =>
    request<{ deleted: boolean }>(`/api/accounting/general-ledger/account-groups/${encodeURIComponent(id)}`, { method: "DELETE" }),
  getGeneralLedgerAccounts: (legalEntityId: string) =>
    request<GeneralLedgerAccount[]>(`/api/accounting/general-ledger/accounts?legalEntityId=${encodeURIComponent(legalEntityId)}`),
  createGeneralLedgerAccount: (input: {
    legalEntityId: string; accountGroupId: string; code: string; name: string;
    accountType: GeneralLedgerAccountGroup["accountType"];
  }) => request<GeneralLedgerAccount>("/api/accounting/general-ledger/accounts", {
    method: "POST", body: JSON.stringify(input)
  }),
  updateGeneralLedgerAccount: (id: string, input: {
    legalEntityId: string; accountGroupId: string; code: string; name: string;
    accountType: GeneralLedgerAccountGroup["accountType"];
  }) => request<GeneralLedgerAccount>(`/api/accounting/general-ledger/accounts/${encodeURIComponent(id)}`, {
    method: "PUT", body: JSON.stringify(input)
  }),
  deleteGeneralLedgerAccount: (id: string) =>
    request<{ deleted: boolean }>(`/api/accounting/general-ledger/accounts/${encodeURIComponent(id)}`, { method: "DELETE" }),
  getGeneralLedgerJournals: (legalEntityId: string) =>
    request<GeneralLedgerJournal[]>(`/api/accounting/general-ledger/journals?legalEntityId=${encodeURIComponent(legalEntityId)}`),
  createGeneralLedgerJournal: (input: GeneralLedgerJournalDraft, idempotencyKey: string) => request<GeneralLedgerJournal>("/api/accounting/general-ledger/journals", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(input)
  }),
  updateGeneralLedgerJournal: (id: string, input: GeneralLedgerJournalDraft) =>
    request<GeneralLedgerJournal>(`/api/accounting/general-ledger/journals/${encodeURIComponent(id)}`, {
      method: "PUT", body: JSON.stringify(input)
    }),
  deleteGeneralLedgerJournal: (id: string) =>
    request<{ deleted: boolean }>(`/api/accounting/general-ledger/journals/${encodeURIComponent(id)}`, { method: "DELETE" }),
  submitGeneralLedgerJournal: (id: string) =>
    request<GeneralLedgerJournal>(`/api/accounting/general-ledger/journals/${encodeURIComponent(id)}/submit`, {
      method: "POST", body: "{}"
    }),
  approveGeneralLedgerJournal: (id: string) =>
    request<GeneralLedgerJournal>(`/api/accounting/general-ledger/journals/${encodeURIComponent(id)}/approve`, {
      method: "POST", body: "{}"
    }),
  postGeneralLedgerJournal: (id: string) =>
    request<GeneralLedgerJournal>(`/api/accounting/general-ledger/journals/${encodeURIComponent(id)}/post`, {
      method: "POST", body: "{}"
    }),
  lockAccountingPeriod: (id: string) =>
    request<Pick<AccountingPeriod, "id" | "legalEntityId" | "name" | "status" | "lockedAt">>(`/api/accounting/general-ledger/periods/${encodeURIComponent(id)}/lock`, {
      method: "POST", body: "{}"
    }),
  getGeneralLedgerTrialBalance: (legalEntityId: string, from: string, to: string) =>
    request<TrialBalance>(`/api/accounting/general-ledger/trial-balance?legalEntityId=${encodeURIComponent(legalEntityId)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
};
