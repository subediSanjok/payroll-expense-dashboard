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

const configuredApiUrl = typeof __API_URL__ === "undefined" ? "" : __API_URL__;
const API_URL = (configuredApiUrl || "http://localhost:3001").replace(/\/$/, "");

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...options?.headers }
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({ message: "Request failed" })) as { message?: string };
    throw new Error(body.message ?? "Request failed");
  }

  return response.json() as Promise<T>;
}

export const api = {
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
