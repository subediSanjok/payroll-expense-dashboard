import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { api } from "../api";
import expensesReducer from "../features/expenses/expensesSlice";
import payrollReducer from "../features/payroll/payrollSlice";
import Compensation from "./Compensation";
import type { CompensationComponent, Employee } from "../types";

jest.mock("../api", () => ({
  api: {
    getEmployees: jest.fn(),
    getCompensationComponents: jest.fn(),
    createCompensationComponent: jest.fn(),
    reviewCompensationComponent: jest.fn(),
    updateCompensationComponent: jest.fn(),
    deleteCompensationComponent: jest.fn()
  }
}));

const employee: Employee = {
  id: "EMP-1", name: "Avery Adams", role: "Engineer", initials: "AA",
  salary: 5000, status: "Pending", department: "Engineering",
  employmentStatus: "active", salaryCurrency: "USD"
};
const statutoryComponent: CompensationComponent = {
  id: "COMP-1",
  employeeId: employee.id,
  code: "LOCAL_TAX",
  name: "Local tax",
  componentType: "deduction",
  calculationMethod: "percentage",
  amount: 5,
  percentageBasis: "base_salary",
  currencyCode: "USD",
  frequency: "monthly",
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
  isStatutory: true,
  jurisdictionCode: "US",
  sourceUrl: "https://example.gov/rule",
  sourceVerifiedOn: "2026-01-01",
  reviewedBy: null,
  status: "draft"
};

function renderCompensation() {
  const store = configureStore({ reducer: { payroll: payrollReducer, expenses: expensesReducer } });
  render(<Provider store={store}><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }} initialEntries={[`/compensation?employee=${employee.id}`]}><Compensation /></MemoryRouter></Provider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  (api.getEmployees as jest.Mock).mockResolvedValue([employee]);
  (api.getCompensationComponents as jest.Mock).mockResolvedValue([]);
});

it("captures statutory evidence and requires a named review before payroll use", async () => {
  (api.createCompensationComponent as jest.Mock).mockResolvedValue(statutoryComponent);
  (api.reviewCompensationComponent as jest.Mock).mockResolvedValue({
    ...statutoryComponent, status: "reviewed", reviewedBy: "Local reviewer"
  });
  renderCompensation();

  await screen.findByText("Avery Adams · EMP-1");
  fireEvent.change(screen.getByLabelText("Code"), { target: { value: "LOCAL_TAX" } });
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Local tax" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Statutory component" }));
  fireEvent.change(screen.getByLabelText("Jurisdiction code"), { target: { value: "US" } });
  fireEvent.change(screen.getByLabelText("Official source URL"), { target: { value: "https://example.gov/rule" } });
  fireEvent.change(screen.getByLabelText("Source checked on"), { target: { value: "2026-01-01" } });
  fireEvent.click(screen.getByRole("button", { name: "Add component" }));

  expect(await screen.findByText(/saved as draft/)).toBeInTheDocument();
  expect(api.createCompensationComponent).toHaveBeenCalledWith(employee.id, expect.objectContaining({
    isStatutory: true,
    jurisdictionCode: "US",
    sourceUrl: "https://example.gov/rule",
    sourceVerifiedOn: "2026-01-01"
  }));
  fireEvent.change(screen.getByLabelText("Reviewer name for Local tax"), { target: { value: "Local reviewer" } });
  fireEvent.click(screen.getByRole("button", { name: "Review" }));

  expect(await screen.findByText(/Review recorded/)).toBeInTheDocument();
  expect(api.reviewCompensationComponent).toHaveBeenCalledWith("COMP-1", "Local reviewer");
});
