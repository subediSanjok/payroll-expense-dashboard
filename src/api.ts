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
  PayrollPeriod,
  ReportingConversion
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
  login: (email: string, password: string) =>
    request<Pick<AuthSession, "user" | "workspaces" | "selectedWorkspaceId" | "csrfToken">>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password })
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
    request<BudgetAnalysis>(`/api/budgets/analysis?month=${encodeURIComponent(periodMonth)}${legalEntityId ? `&legalEntityId=${encodeURIComponent(legalEntityId)}` : ""}`)
};
