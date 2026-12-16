import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import payrollReducer from "../features/payroll/payrollSlice";
import expensesReducer from "../features/expenses/expensesSlice";
import { api } from "../api";
import Overview from "./Overview";

jest.mock("../api", () => ({
  api: {
    getEmployees: jest.fn(),
    getExpenses: jest.fn(),
    convertForReporting: jest.fn(),
    getPayrollPeriods: jest.fn(),
    getBudgetAnalysis: jest.fn()
  }
}));

jest.mock("../app/AuthContext", () => ({
  useAuth: () => ({ session: { role: "owner", selectedWorkspaceId: "WS-DEFAULT" } })
}));

beforeEach(() => {
  jest.clearAllMocks();
  (api.getEmployees as jest.Mock).mockResolvedValue([{
    id: "EMP-001", name: "Olivia Rhye", role: "Designer", initials: "OR",
    salary: 7200, status: "Paid", department: "Design"
  }]);
  (api.getExpenses as jest.Mock).mockResolvedValue([
    { id: "EXP-001", title: "Flight", category: "Travel", date: "2026-12-01", amount: 50, status: "Approved" },
    { id: "EXP-002", title: "License", category: "Software", date: "2026-12-02", amount: 25, status: "Pending" },
    { id: "EXP-003", title: "Stationery", category: "Office", date: "2026-12-03", amount: 25, status: "Approved" }
  ]);
  (api.getPayrollPeriods as jest.Mock).mockResolvedValue([]);
  (api.getBudgetAnalysis as jest.Mock).mockResolvedValue({ periodMonth: "2026-12", reportingCurrency: "USD", items: [] });
  (api.convertForReporting as jest.Mock).mockImplementation(async (items: Array<{ id: string; amount: number | string; effectiveDate: string }>) => ({
    currencyCode: "USD",
    items: items.map(item => ({
      id: item.id, amount: String(item.amount), currencyCode: "USD",
      rate: "1", rateType: "identity", effectiveFrom: item.effectiveDate, sources: []
    }))
  }));
});

it("renders expense breakdown from current data and downloads a CSV report", async () => {
  const createObjectURL = jest.fn(() => "blob:overview");
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: jest.fn() });
  const clickLink = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  const store = configureStore({ reducer: { payroll: payrollReducer, expenses: expensesReducer } });
  render(<Provider store={store}><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Overview /></MemoryRouter></Provider>);

  expect(await screen.findByRole("img", {
    name: "Expense categories: Travel 50 percent, Software 25 percent, Office 25 percent"
  })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Export report" }));
  expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
  expect(clickLink).toHaveBeenCalled();

  clickLink.mockRestore();
  delete (URL as { createObjectURL?: typeof URL.createObjectURL }).createObjectURL;
  delete (URL as { revokeObjectURL?: typeof URL.revokeObjectURL }).revokeObjectURL;
});

it("withholds a reporting total when a transaction has no effective exchange rate", async () => {
  (api.convertForReporting as jest.Mock).mockImplementation(async (items: Array<{ id: string; amount: number | string; effectiveDate: string }>) => ({
    currencyCode: "EUR",
    items: items.map(item => ({
      id: item.id,
      amount: item.id === "EXP-002" ? null : String(item.amount),
      currencyCode: "EUR",
      rate: item.id === "EXP-002" ? null : "1",
      rateType: item.id === "EXP-002" ? null : "demo",
      effectiveFrom: item.effectiveDate,
      sources: []
    }))
  }));
  const store = configureStore({ reducer: { payroll: payrollReducer, expenses: expensesReducer } });
  render(<Provider store={store}><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Overview /></MemoryRouter></Provider>);

  expect(await screen.findByText(/A dated exchange rate is missing/)).toBeInTheDocument();
  expect(screen.getAllByText("Rate unavailable")).toHaveLength(2);
  expect(screen.getByText(/demo exchange rates/)).toBeInTheDocument();
});
