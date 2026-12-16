import { fireEvent, render, screen } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { api } from "../api";
import payrollReducer from "../features/payroll/payrollSlice";
import expensesReducer from "../features/expenses/expensesSlice";
import { ReportingPeriodProvider } from "../app/ReportingPeriodContext";
import Settings from "./Settings";

jest.mock("../api", () => ({
  api: {
    getLegalEntities: jest.fn(),
    getDepartments: jest.fn(),
    getExchangeRates: jest.fn(),
    getReportingCurrency: jest.fn(),
    updateReportingCurrency: jest.fn(),
    createExchangeRate: jest.fn(),
    createDepartment: jest.fn(),
    getWorkspace: jest.fn(),
    getMembers: jest.fn(),
    getAuditEvents: jest.fn()
  }
}));

jest.mock("../app/AuthContext", () => ({
  useAuth: () => ({
    session: {
      user: { id: "USR-1", email: "owner@example.test", displayName: "Owner" },
      workspaces: [{ id: "WS-DEFAULT", name: "Test", role: "owner" }],
      selectedWorkspaceId: "WS-DEFAULT",
      csrfToken: "test",
      role: "owner",
      entityIds: [],
      allEntities: true,
      expiresAt: null
    },
    refreshSession: jest.fn().mockResolvedValue(null)
  })
}));

beforeEach(() => {
  jest.clearAllMocks();
  (api.getLegalEntities as jest.Mock).mockResolvedValue([]);
  (api.getDepartments as jest.Mock).mockResolvedValue([]);
  (api.getExchangeRates as jest.Mock).mockResolvedValue([]);
  (api.getReportingCurrency as jest.Mock).mockResolvedValue({ currencyCode: "USD" });
  (api.updateReportingCurrency as jest.Mock).mockImplementation(async currencyCode => ({ currencyCode }));
  (api.createExchangeRate as jest.Mock).mockImplementation(async rate => ({ id: "FX-1", ...rate, createdAt: "" }));
  (api.getWorkspace as jest.Mock).mockResolvedValue({ id: "WS-DEFAULT", name: "Test", created_at: "" });
  (api.getMembers as jest.Mock).mockResolvedValue([]);
  (api.getAuditEvents as jest.Mock).mockResolvedValue([]);
});

function renderSettings() {
  const store = configureStore({ reducer: { payroll: payrollReducer, expenses: expensesReducer } });
  return render(<Provider store={store}><ReportingPeriodProvider><Settings /></ReportingPeriodProvider></Provider>);
}

it("saves reporting currency and records a dated user-attested rate with its source", async () => {
  renderSettings();
  const currencyInput = await screen.findByRole("textbox", { name: "Reporting currency code" });
  fireEvent.change(currencyInput, { target: { value: "EUR" } });
  fireEvent.click(screen.getByRole("button", { name: "Save currency" }));
  expect(await screen.findByText("Reporting currency set to EUR.")).toBeInTheDocument();
  expect(api.updateReportingCurrency).toHaveBeenCalledWith("EUR");

  fireEvent.change(screen.getByLabelText("From currency"), { target: { value: "USD" } });
  fireEvent.change(screen.getByLabelText("To currency"), { target: { value: "EUR" } });
  fireEvent.change(screen.getByLabelText("Rate"), { target: { value: "0.91" } });
  fireEvent.change(screen.getByLabelText("Rate classification"), { target: { value: "verified" } });
  fireEvent.change(screen.getByLabelText("Source name"), { target: { value: "Treasury feed" } });
  fireEvent.change(screen.getByLabelText(/Source URL/), { target: { value: "https://rates.example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Add rate" }));

  expect(await screen.findByText("User-attested exchange rate saved.")).toBeInTheDocument();
  expect(api.createExchangeRate).toHaveBeenCalledWith(expect.objectContaining({
    fromCurrency: "USD",
    toCurrency: "EUR",
    rate: "0.91",
    rateType: "verified",
    sourceName: "Treasury feed",
    sourceUrl: "https://rates.example.test"
  }));
  expect(screen.getByText(/does not independently verify the rate or source/)).toBeInTheDocument();
});
