import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { fireEvent, render, screen, within } from "@testing-library/react";
import payrollReducer from "./features/payroll/payrollSlice";
import expensesReducer from "./features/expenses/expensesSlice";
import { api } from "./api";
import App from "./App";

jest.mock("./api", () => ({
  api: {
    getAuthSession: jest.fn(),
    getEmployees: jest.fn(),
    getExpenses: jest.fn(),
    getLegalEntities: jest.fn(),
    getDepartments: jest.fn(),
    getExchangeRates: jest.fn(),
    getReportingCurrency: jest.fn(),
    updateReportingCurrency: jest.fn(),
    createExchangeRate: jest.fn(),
    convertForReporting: jest.fn(),
    getCompensationComponents: jest.fn(),
    getPayrollPeriods: jest.fn(),
    getPayrollHistory: jest.fn(),
    getBudgetAnalysis: jest.fn(),
    getWorkspace: jest.fn(),
    getMembers: jest.fn(),
    getAuditEvents: jest.fn()
  },
  setApiSecurityContext: jest.fn()
}));

const employee = {
  id: "EMP-001",
  name: "Olivia Rhye",
  role: "Designer",
  initials: "OR",
  salary: 7200,
  status: "Pending" as const,
  department: "Design"
};
const expense = {
  id: "EXP-201",
  title: "Team travel",
  category: "Travel",
  date: "2026-12-01",
  amount: 125.5,
  status: "Pending" as const,
  employeeId: employee.id,
  employeeName: employee.name
};

function renderApp() {
  const store = configureStore({
    reducer: { payroll: payrollReducer, expenses: expensesReducer }
  });
  return render(<Provider store={store}><App /></Provider>);
}

beforeEach(() => {
  window.history.replaceState({}, "", "/");
  window.localStorage.clear();
  jest.clearAllMocks();
  (api.getAuthSession as jest.Mock).mockResolvedValue({
    user: { id: "USR-1", email: "owner@example.test", displayName: "Workspace Owner" },
    workspaces: [{ id: "WS-DEFAULT", name: "Test workspace", role: "owner" }],
    selectedWorkspaceId: "WS-DEFAULT",
    csrfToken: "test-csrf",
    role: "owner",
    entityIds: [],
    allEntities: true,
    expiresAt: null
  });
  (api.getWorkspace as jest.Mock).mockResolvedValue({ id: "WS-DEFAULT", name: "Test workspace", created_at: "" });
  (api.getMembers as jest.Mock).mockResolvedValue([]);
  (api.getAuditEvents as jest.Mock).mockResolvedValue([]);
  (api.getEmployees as jest.Mock).mockResolvedValue([employee]);
  (api.getExpenses as jest.Mock).mockResolvedValue([expense]);
  (api.getLegalEntities as jest.Mock).mockResolvedValue([]);
  (api.getDepartments as jest.Mock).mockResolvedValue([]);
  (api.getExchangeRates as jest.Mock).mockResolvedValue([]);
  (api.getReportingCurrency as jest.Mock).mockResolvedValue({ currencyCode: "USD" });
  (api.updateReportingCurrency as jest.Mock).mockImplementation(async currencyCode => ({ currencyCode }));
  (api.createExchangeRate as jest.Mock).mockImplementation(async rate => ({ id: "FX-1", ...rate, createdAt: "" }));
  (api.convertForReporting as jest.Mock).mockImplementation(async (items: Array<{ id: string; amount: number | string; effectiveDate: string }>) => ({
    currencyCode: "USD",
    items: items.map(item => ({
      id: item.id, amount: String(item.amount), currencyCode: "USD",
      rate: "1", rateType: "identity", effectiveFrom: item.effectiveDate, sources: []
    }))
  }));
  (api.getCompensationComponents as jest.Mock).mockResolvedValue([]);
  (api.getPayrollPeriods as jest.Mock).mockResolvedValue([]);
  (api.getPayrollHistory as jest.Mock).mockResolvedValue([]);
  (api.getBudgetAnalysis as jest.Mock).mockResolvedValue({ periodMonth: "2026-12", reportingCurrency: "USD", items: [] });
});

it("navigates through every workspace link and shows the matching page", async () => {
  renderApp();

  expect(await screen.findByRole("heading", { name: "Welcome back, Jordan" }, { timeout: 3000 })).toBeInTheDocument();
  const navigation = screen.getByRole("navigation", { name: "Workspace navigation" });

  fireEvent.click(within(navigation).getByRole("link", { name: "Employees" }));
  expect(await screen.findByRole("heading", { name: "Employees", level: 2 }, { timeout: 3000 })).toBeInTheDocument();

  fireEvent.click(within(navigation).getByRole("link", { name: "Compensation" }));
  expect(await screen.findByRole("heading", { name: "Compensation components", level: 2 }, { timeout: 3000 })).toBeInTheDocument();

  fireEvent.click(within(navigation).getByRole("link", { name: "Payroll periods" }));
  expect(await screen.findByRole("heading", { name: "Payroll periods", level: 2 }, { timeout: 3000 })).toBeInTheDocument();

  fireEvent.click(within(navigation).getByRole("link", { name: "Expenses" }));
  expect(await screen.findByRole("heading", { name: "Expenses", level: 2 }, { timeout: 3000 })).toBeInTheDocument();

  fireEvent.click(within(navigation).getByRole("link", { name: "Budgets & reports" }));
  expect(await screen.findByRole("heading", { name: "Budgets & reports", level: 2 }, { timeout: 3000 })).toBeInTheDocument();

  fireEvent.click(within(navigation).getByRole("link", { name: "Settings" }));
  expect(await screen.findByRole("heading", { name: "Settings", level: 2 }, { timeout: 3000 })).toBeInTheDocument();

  fireEvent.click(within(navigation).getByRole("link", { name: "Help center" }));
  expect(await screen.findByRole("heading", { name: "Frequently asked questions" })).toBeInTheDocument();

  fireEvent.click(within(navigation).getByRole("link", { name: "Overview" }));
  expect(await screen.findByRole("heading", { name: "Payroll overview" })).toBeInTheDocument();
});

it("searches records globally and opens the corresponding filtered list", async () => {
  renderApp();

  await screen.findByText("Olivia Rhye", {}, { timeout: 3000 });
  const search = await screen.findByRole("searchbox", { name: "Search employees and expenses" });
  fireEvent.change(search, { target: { value: "Olivia" } });
  fireEvent.click(await screen.findByRole("link", { name: /Olivia Rhye/ }));

  expect(await screen.findByRole("heading", { name: "Employees", level: 2 }, { timeout: 3000 })).toBeInTheDocument();
  expect(await screen.findByText("Olivia Rhye")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Filter employees" })).toHaveValue("Olivia Rhye");
});
