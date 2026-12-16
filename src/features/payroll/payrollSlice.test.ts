import reducer, { createEmployee, deleteEmployee, fetchEmployees, updateEmployee } from "./payrollSlice";

const employee = {
  id: "EMP-003", name: "Lana Steiner", role: "Marketing Manager", initials: "LS",
  salary: 6800, status: "Pending" as const, department: "Marketing",
  employmentStatus: "active" as const, salaryCurrency: "USD"
};

describe("payroll employee state", () => {
  it("loads employee records from the API", () => {
    const state = reducer(undefined, fetchEmployees.fulfilled([employee], "", undefined));
    expect(state.employees).toEqual([employee]);
    expect(state.loading).toBe(false);
  });

  it("applies backend-confirmed employee edits and deletion", () => {
    const loaded = reducer(undefined, fetchEmployees.fulfilled([employee], "", undefined));
    const edited = { ...employee, role: "Senior analyst" };
    const afterEdit = reducer(loaded, updateEmployee.fulfilled(edited, "request-1", {
      id: employee.id,
      employee: { ...employee, role: "Senior analyst" }
    }));
    const afterDelete = reducer(afterEdit, deleteEmployee.fulfilled(employee.id, "request-2", employee.id));

    expect(afterEdit.employees[0].role).toBe("Senior analyst");
    expect(afterDelete.employees).toEqual([]);
  });

  it("keeps a failed employee creation visible as an error", () => {
    const failed = createEmployee.rejected(new Error("Duplicate employee ID"), "request-3", employee);
    const state = reducer(undefined, failed);

    expect(state.employees).toEqual([]);
    expect(state.error).toBe("Duplicate employee ID");
  });
});
