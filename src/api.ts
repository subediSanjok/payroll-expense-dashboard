import type { Employee, Expense } from "./types";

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
  markEmployeePaid: (id: string) =>
    request<Employee>(`/api/employees/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status: "Paid" })
    }),
  runPayroll: () =>
    request<{ employees: Employee[]; updatedCount: number }>("/api/payroll/run", { method: "POST" }),
  getExpenses: () => request<Expense[]>("/api/expenses"),
  createExpense: (expense: Expense) =>
    request<Expense>("/api/expenses", { method: "POST", body: JSON.stringify(expense) }),
  updateExpense: (id: string, expense: Omit<Expense, "id" | "employeeName">) =>
    request<Expense>(`/api/expenses/${id}`, { method: "PUT", body: JSON.stringify(expense) }),
  deleteExpense: (id: string) =>
    request<{ message: string }>(`/api/expenses/${id}`, { method: "DELETE" }),
  approveExpense: (id: string) =>
    request<Expense>(`/api/expenses/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status: "Approved" })
    })
};
