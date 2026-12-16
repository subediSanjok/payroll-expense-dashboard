import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen, waitForElementToBeRemoved, within } from "@testing-library/react";
import payrollReducer from "../features/payroll/payrollSlice";
import expensesReducer from "../features/expenses/expensesSlice";
import Expenses from "./Expenses";
import { api } from "../api";

jest.mock("../api", () => ({
  api: {
    getEmployees: jest.fn(),
    getExpenses: jest.fn(),
    decideExpense: jest.fn(),
    createExpense: jest.fn(),
    updateExpense: jest.fn(),
    deleteExpense: jest.fn()
  }
}));

const pendingExpense = {
  id: "EXP-203",
  title: "Figma annual plan",
  category: "Software",
  date: "2026-12-07",
  amount: 240,
  status: "Pending" as const,
  employeeId: null,
  employeeName: null
};

function renderExpenses() {
  const store = configureStore({ reducer: { payroll: payrollReducer, expenses: expensesReducer } });
  render(<Provider store={store}><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Expenses /></MemoryRouter></Provider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  (api.getExpenses as jest.Mock).mockResolvedValue([pendingExpense]);
  (api.getEmployees as jest.Mock).mockResolvedValue([]);
});

it("keeps an expense pending when a named approval decision fails in the backend", async () => {
  (api.decideExpense as jest.Mock).mockRejectedValue(new Error("Approval failed"));
  renderExpenses();

  await screen.findByText("Figma annual plan");
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  fireEvent.change(screen.getByLabelText("Reviewer name"), { target: { value: "Finance reviewer" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm approved" }));

  expect((await screen.findAllByRole("alert"))[0]).toHaveTextContent("Approval failed");
  const row = screen.getByRole("row", { name: /Figma annual plan/ });
  expect(within(row).getByText("Pending")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
});

it("submits a named approval and reflects the backend audit record", async () => {
  (api.decideExpense as jest.Mock).mockImplementation(async (id, decision, reviewerName, comment) => ({
    ...pendingExpense,
    id,
    status: decision,
    review: { action: "approved", reviewerName, comment: comment || null, reviewedAt: "2026-12-16" }
  }));
  renderExpenses();
  await screen.findByText("Figma annual plan");
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  fireEvent.change(screen.getByLabelText("Reviewer name"), { target: { value: "Finance reviewer" } });
  fireEvent.change(screen.getByLabelText("Comment (optional)"), { target: { value: "Receipt checked" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirm approved" }));

  const row = screen.getByRole("row", { name: /Figma annual plan/ });
  expect(await within(row).findByText("Approved")).toBeInTheDocument();
  expect(api.decideExpense).toHaveBeenCalledWith("EXP-203", "Approved", "Finance reviewer", "Receipt checked");
  expect(within(row).getByText(/Finance reviewer/)).toBeInTheDocument();
});

it("filters expenses by status and prevents editing finalized claims", async () => {
  (api.getExpenses as jest.Mock).mockResolvedValue([
    pendingExpense,
    { ...pendingExpense, id: "EXP-204", title: "Approved travel", status: "Approved" as const }
  ]);
  renderExpenses();
  await screen.findByText("Approved travel");
  fireEvent.change(screen.getByLabelText("Filter by status"), { target: { value: "Approved" } });
  expect(screen.getByText("Approved travel")).toBeInTheDocument();
  expect(screen.queryByText("Figma annual plan")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit Approved travel" })).not.toBeInTheDocument();
});

it("keeps the expense form open when creating an expense fails", async () => {
  (api.createExpense as jest.Mock).mockRejectedValue(new Error("Expense ID already exists"));
  renderExpenses();

  await screen.findByText("Figma annual plan");
  fireEvent.click(screen.getByRole("button", { name: "Add expense" }));
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "New expense" } });
  fireEvent.change(screen.getByLabelText("Expense category"), { target: { value: "Travel" } });
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "35" } });
  fireEvent.change(screen.getByLabelText("Currency code"), { target: { value: "EUR" } });
  fireEvent.click(screen.getByRole("button", { name: "Save expense" }));

  expect((await screen.findAllByRole("alert"))[0]).toHaveTextContent("Expense ID already exists");
  expect(screen.getByRole("heading", { name: "Add expense" })).toBeInTheDocument();
});

it("creates, edits, and deletes an expense using backend-confirmed results", async () => {
  (api.createExpense as jest.Mock).mockImplementation(async expense => ({ ...expense, employeeName: null }));
  (api.updateExpense as jest.Mock).mockImplementation(async (id, expense) => ({ id, ...expense, employeeName: null }));
  (api.deleteExpense as jest.Mock).mockResolvedValue({ message: "Expense deleted" });
  jest.spyOn(window, "confirm").mockReturnValue(true);
  renderExpenses();

  await screen.findByText("Figma annual plan");
  fireEvent.click(screen.getByRole("button", { name: "Add expense" }));
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "New travel" } });
  fireEvent.change(screen.getByLabelText("Expense category"), { target: { value: "Travel" } });
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "35" } });
  fireEvent.change(screen.getByLabelText("Currency code"), { target: { value: "EUR" } });
  fireEvent.click(screen.getByRole("button", { name: "Save expense" }));
  await screen.findByText("New travel");

  fireEvent.click(screen.getByRole("button", { name: "Edit New travel" }));
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Client travel" } });
  fireEvent.click(screen.getByRole("button", { name: "Save expense" }));
  await screen.findByText("Client travel");

  const createdId = (api.createExpense as jest.Mock).mock.calls[0][0].id;
  fireEvent.click(screen.getByRole("button", { name: "Delete Client travel" }));
  await waitForElementToBeRemoved(() => screen.queryByText("Client travel"));
  expect(api.createExpense).toHaveBeenCalledWith(expect.objectContaining({ amount: "35", currencyCode: "EUR" }));
  expect(api.updateExpense).toHaveBeenCalledWith(createdId, expect.objectContaining({ title: "Client travel", currencyCode: "EUR" }));
  expect(api.deleteExpense).toHaveBeenCalledWith(createdId);
});
