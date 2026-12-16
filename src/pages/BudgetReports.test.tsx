import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import payrollReducer from "../features/payroll/payrollSlice";
import expensesReducer from "../features/expenses/expensesSlice";
import { api } from "../api";
import BudgetReports from "./BudgetReports";

jest.mock("../api", () => ({
  api: {
    getBudgetAnalysis: jest.fn(),
    getLegalEntities: jest.fn(),
    createBudget: jest.fn(),
    updateBudget: jest.fn(),
    deleteBudget: jest.fn()
  }
}));

const analysis = {
  periodMonth: "2026-01",
  reportingCurrency: "USD",
  items: [{
    id: "BUD-1", periodMonth: "2026-01", category: "Travel", legalEntityId: null,
    legalEntityName: null, amount: "100.0000", budgetAmount: "100.00",
    currencyCode: "USD", createdBy: null, createdAt: "2026-01-01",
    actualAmount: "80.00", pendingAmount: "15.00", remainingAmount: "20.00",
    utilizationPercent: "80.00", status: "near_limit" as const,
    actualMissingCount: 0, pendingMissingCount: 0, actualRateTypes: ["demo"], pendingRateTypes: [],
    actualRateSources: ["Illustrative fixture"], pendingRateSources: [], unbudgeted: false
  }, {
    id: "unbudgeted:null:Office", periodMonth: "2026-01", category: "Office",
    legalEntityId: null, legalEntityName: null, amount: null, budgetAmount: null,
    currencyCode: "USD", createdBy: null, createdAt: null,
    actualAmount: "10.00", pendingAmount: "0.00", remainingAmount: null,
    utilizationPercent: null, status: "unbudgeted" as const,
    actualMissingCount: 0, pendingMissingCount: 0, actualRateTypes: ["identity"], pendingRateTypes: [],
    actualRateSources: [], pendingRateSources: [], unbudgeted: true
  }]
};

function renderPage() {
  const store = configureStore({ reducer: { payroll: payrollReducer, expenses: expensesReducer } });
  render(<Provider store={store}><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><BudgetReports /></MemoryRouter></Provider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  (api.getBudgetAnalysis as jest.Mock).mockResolvedValue(analysis);
  (api.getLegalEntities as jest.Mock).mockResolvedValue([]);
});

it("renders database-backed actual, pending, budget, and unbudgeted report data", async () => {
  renderPage();
  expect(await screen.findByText("80.00%")).toBeInTheDocument();
  expect(screen.getByText("$80.00")).toBeInTheDocument();
  expect(screen.getByText("$15.00")).toBeInTheDocument();
  expect(screen.getByText("Unbudgeted")).toBeInTheDocument();
  expect(screen.getByLabelText("Travel: 80.00 percent of budget used")).toBeInTheDocument();
});

it("creates a monthly budget and reloads the analysis", async () => {
  (api.createBudget as jest.Mock).mockResolvedValue({ id: "BUD-2" });
  renderPage();
  await screen.findByText("$80.00");
  fireEvent.click(screen.getByRole("button", { name: "Add budget" }));
  fireEvent.change(screen.getByLabelText("Category"), { target: { value: "Software" } });
  fireEvent.change(screen.getByLabelText("Budget amount"), { target: { value: "500" } });
  fireEvent.change(screen.getByLabelText("Currency code"), { target: { value: "USD" } });
  fireEvent.click(screen.getByRole("button", { name: "Save budget" }));

  await waitFor(() => expect(api.createBudget).toHaveBeenCalledWith(expect.objectContaining({
    periodMonth: expect.any(String),
    category: "Software",
    amount: "500",
    currencyCode: "USD"
  })));
  await waitFor(() => expect(api.getBudgetAnalysis).toHaveBeenCalledTimes(2));
});
