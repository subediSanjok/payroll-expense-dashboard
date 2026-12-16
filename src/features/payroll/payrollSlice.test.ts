import reducer, { fetchEmployees, markAsPaid, markEmployeePaid, runPayroll } from "./payrollSlice";

describe("payroll reducer", () => {
  it("marks a pending employee as paid", () => {
    const loaded = reducer(undefined, fetchEmployees.fulfilled([{
      id: "EMP-003", name: "Lana Steiner", role: "Marketing Manager", initials: "LS",
      salary: 6800, status: "Pending", department: "Marketing"
    }], "", undefined));
    const state = reducer(loaded, markAsPaid("EMP-003"));
    expect(state.employees.find(person => person.id === "EMP-003")?.status).toBe("Paid");
  });
  it("leaves the state unchanged for an unknown employee", () => {
    const before = reducer(undefined, { type: "unknown" });
    const after = reducer(before, markAsPaid("missing"));
    expect(after).toEqual(before);
  });

  it("does not mark an employee paid when the API request fails", () => {
    const loaded = reducer(undefined, fetchEmployees.fulfilled([{
      id: "EMP-003", name: "Lana Steiner", role: "Marketing Manager", initials: "LS",
      salary: 6800, status: "Pending", department: "Marketing"
    }], "", undefined));
    const failed = markEmployeePaid.rejected(new Error("API unavailable"), "request-1", "EMP-003");
    const state = reducer(loaded, failed);

    expect(state.employees[0].status).toBe("Pending");
    expect(state.error).toBe("API unavailable");
  });

  it("applies backend-confirmed payroll results", () => {
    const loaded = reducer(undefined, fetchEmployees.fulfilled([{
      id: "EMP-003", name: "Lana Steiner", role: "Marketing Manager", initials: "LS",
      salary: 6800, status: "Pending", department: "Marketing"
    }], "", undefined));
    const state = reducer(loaded, runPayroll.fulfilled({
      employees: [{
        id: "EMP-003", name: "Lana Steiner", role: "Marketing Manager", initials: "LS",
        salary: 6800, status: "Paid", department: "Marketing"
      }],
      updatedCount: 1
    }, "request-2", undefined));

    expect(state.employees[0].status).toBe("Paid");
  });
});