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
    createEmployee: jest.fn(),
    updateEmployee: jest.fn(),
    deleteEmployee: jest.fn(),
    getLegalEntities: jest.fn(),
    getDepartments: jest.fn()
  }
}));

const employee = {
  id: "EMP-003",
  name: "Lana Steiner",
  role: "Marketing Manager",
  initials: "LS",
  salary: 6800,
  status: "Pending" as const,
  department: "Marketing",
  employmentStatus: "active" as const,
  salaryCurrency: "USD"
};

function renderEmployees() {
  const store = configureStore({ reducer: { payroll: payrollReducer, expenses: expensesReducer } });
  render(<Provider store={store}><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Employees /></MemoryRouter></Provider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  (api.getEmployees as jest.Mock).mockResolvedValue([employee]);
  (api.getLegalEntities as jest.Mock).mockResolvedValue([]);
  (api.getDepartments as jest.Mock).mockResolvedValue([]);
});
afterEach(() => jest.restoreAllMocks());

it("filters employee records and shows employment state rather than legacy payment status", async () => {
  renderEmployees();

  await screen.findByText("Lana Steiner");
  fireEvent.change(screen.getByRole("textbox", { name: "Filter employees" }), { target: { value: "Lana" } });
  expect(screen.getByText("Lana Steiner")).toBeInTheDocument();
  expect(screen.getByText("Active")).toBeInTheDocument();
  expect(screen.queryByText("Mark paid")).not.toBeInTheDocument();
});

it("keeps the employee form open when the backend rejects the new record", async () => {
  (api.createEmployee as jest.Mock).mockRejectedValue(new Error("Duplicate employee ID"));
  renderEmployees();
  await screen.findByText("Lana Steiner");
  fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "New Person" } });
  fireEvent.change(screen.getByLabelText("Role"), { target: { value: "Analyst" } });
  fireEvent.change(screen.getByLabelText("Initials"), { target: { value: "NP" } });
  fireEvent.change(screen.getByLabelText("Department name"), { target: { value: "Finance" } });
  fireEvent.change(screen.getByLabelText("Monthly base salary"), { target: { value: "5000" } });
  fireEvent.click(screen.getByRole("button", { name: "Save employee" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Duplicate employee ID");
  expect(screen.getByRole("heading", { name: "Add employee" })).toBeInTheDocument();
});

it("creates, edits, and deletes an employee using backend-confirmed results", async () => {
  (api.createEmployee as jest.Mock).mockImplementation(async created => created);
  (api.updateEmployee as jest.Mock).mockImplementation(async (id, updated) => ({ id, ...updated }));
  (api.deleteEmployee as jest.Mock).mockResolvedValue({ message: "Employee deleted" });
  jest.spyOn(window, "confirm").mockReturnValue(true);
  renderEmployees();

  await screen.findByText("Lana Steiner");
  fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "New Person" } });
  fireEvent.change(screen.getByLabelText("Role"), { target: { value: "Analyst" } });
  fireEvent.change(screen.getByLabelText("Initials"), { target: { value: "NP" } });
  fireEvent.change(screen.getByLabelText("Department name"), { target: { value: "Finance" } });
  fireEvent.change(screen.getByLabelText("Monthly base salary"), { target: { value: "5000" } });
  fireEvent.click(screen.getByRole("button", { name: "Save employee" }));
  await screen.findByText("New Person");
  const createdId = (api.createEmployee as jest.Mock).mock.calls[0][0].id;

  fireEvent.click(screen.getByRole("button", { name: "Edit New Person" }));
  fireEvent.change(screen.getByLabelText("Role"), { target: { value: "Senior analyst" } });
  fireEvent.click(screen.getByRole("button", { name: "Save employee" }));
  await screen.findByText(/Senior analyst/);

  fireEvent.click(screen.getByRole("button", { name: "Delete New Person" }));
  await waitForElementToBeRemoved(() => screen.queryByText("New Person"));
  expect(api.createEmployee).toHaveBeenCalledTimes(1);
  expect(api.updateEmployee).toHaveBeenCalledWith(createdId, expect.objectContaining({ role: "Senior analyst" }));
  expect(api.deleteEmployee).toHaveBeenCalledWith(createdId);
});
