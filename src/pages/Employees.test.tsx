import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen, waitForElementToBeRemoved } from "@testing-library/react";
import payrollReducer from "../features/payroll/payrollSlice";
import expensesReducer from "../features/expenses/expensesSlice";
import Employees from "./Employees";
import { api } from "../api";

jest.mock("../api", () => ({
  api: {
    getEmployees: jest.fn(),
    markEmployeePaid: jest.fn(),
    createEmployee: jest.fn(),
    updateEmployee: jest.fn(),
    deleteEmployee: jest.fn(),
    runPayroll: jest.fn()
  }
}));

const pendingEmployee = {
  id: "EMP-003",
  name: "Lana Steiner",
  role: "Marketing Manager",
  initials: "LS",
  salary: 6800,
  status: "Pending" as const,
  department: "Marketing"
};

function renderEmployees() {
  const store = configureStore({ reducer: { payroll: payrollReducer, expenses: expensesReducer } });
  render(<Provider store={store}><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Employees /></MemoryRouter></Provider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  (api.getEmployees as jest.Mock).mockResolvedValue([pendingEmployee]);
});
afterEach(() => jest.restoreAllMocks());

it("filters employees and reflects a successful payment status update", async () => {
  (api.markEmployeePaid as jest.Mock).mockResolvedValue({ ...pendingEmployee, status: "Paid" });
  renderEmployees();

  await screen.findByText("Lana Steiner");
  fireEvent.change(screen.getByRole("textbox", { name: "Filter employees" }), { target: { value: "Lana" } });
  expect(screen.getByText("Lana Steiner")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
  await screen.findByText("Paid");
  expect(api.markEmployeePaid).toHaveBeenCalledWith("EMP-003");
});

it("does not show a payment as complete when the API rejects it", async () => {
  (api.markEmployeePaid as jest.Mock).mockRejectedValue(new Error("API unavailable"));
  renderEmployees();

  await screen.findByText("Lana Steiner");
  fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("API unavailable");
  expect(screen.getByText("Pending")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Mark paid" })).toBeInTheDocument();
});

it("keeps the employee form open when the backend rejects the new record", async () => {
  (api.createEmployee as jest.Mock).mockRejectedValue(new Error("Duplicate employee ID"));
  renderEmployees();
  await screen.findByText("Lana Steiner");
  fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "New Person" } });
  fireEvent.change(screen.getByLabelText("Role"), { target: { value: "Analyst" } });
  fireEvent.change(screen.getByLabelText("Initials"), { target: { value: "NP" } });
  fireEvent.change(screen.getByLabelText("Department"), { target: { value: "Finance" } });
  fireEvent.change(screen.getByLabelText("Monthly salary"), { target: { value: "5000" } });
  fireEvent.click(screen.getByRole("button", { name: "Save employee" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Duplicate employee ID");
  expect(screen.getByRole("heading", { name: "Add employee" })).toBeInTheDocument();
});

it("confirms demo payroll and updates employees from the backend response", async () => {
  (api.runPayroll as jest.Mock).mockResolvedValue({
    employees: [{ ...pendingEmployee, status: "Paid" }],
    updatedCount: 1
  });
  jest.spyOn(window, "confirm").mockReturnValue(true);
  const alert = jest.spyOn(window, "alert").mockImplementation(() => undefined);
  renderEmployees();

  await screen.findByText("Lana Steiner");
  fireEvent.click(screen.getByRole("button", { name: "Run payroll" }));

  expect(await screen.findByText("Paid")).toBeInTheDocument();
  expect(api.runPayroll).toHaveBeenCalledTimes(1);
  expect(alert).toHaveBeenCalledWith("1 employee record marked as paid. No money was transferred.");
});

it("creates, edits, and deletes an employee using backend-confirmed results", async () => {
  (api.createEmployee as jest.Mock).mockImplementation(async employee => employee);
  (api.updateEmployee as jest.Mock).mockImplementation(async (id, employee) => ({ id, ...employee }));
  (api.deleteEmployee as jest.Mock).mockResolvedValue({ message: "Employee deleted" });
  jest.spyOn(window, "confirm").mockReturnValue(true);
  renderEmployees();

  await screen.findByText("Lana Steiner");
  fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "New Person" } });
  fireEvent.change(screen.getByLabelText("Role"), { target: { value: "Analyst" } });
  fireEvent.change(screen.getByLabelText("Initials"), { target: { value: "NP" } });
  fireEvent.change(screen.getByLabelText("Department"), { target: { value: "Finance" } });
  fireEvent.change(screen.getByLabelText("Monthly salary"), { target: { value: "5000" } });
  fireEvent.click(screen.getByRole("button", { name: "Save employee" }));
  await screen.findByText("New Person");
  const createdId = (api.createEmployee as jest.Mock).mock.calls[0][0].id;

  fireEvent.click(screen.getByRole("button", { name: "Edit New Person" }));
  fireEvent.change(screen.getByLabelText("Role"), { target: { value: "Senior analyst" } });
  fireEvent.click(screen.getByRole("button", { name: "Save employee" }));
  await screen.findByText("Senior analyst");

  fireEvent.click(screen.getByRole("button", { name: "Delete New Person" }));
  await waitForElementToBeRemoved(() => screen.queryByText("New Person"));
  expect(api.createEmployee).toHaveBeenCalledTimes(1);
  expect(api.updateEmployee).toHaveBeenCalledWith(createdId, expect.objectContaining({ role: "Senior analyst" }));
  expect(api.deleteEmployee).toHaveBeenCalledWith(createdId);
});
