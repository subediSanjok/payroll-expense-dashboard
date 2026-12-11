import reducer, { markAsPaid } from "./payrollSlice";

describe("payroll reducer", () => {
  it("marks a pending employee as paid", () => {
    const state = reducer(undefined, markAsPaid("EMP-003"));
    expect(state.employees.find(person => person.id === "EMP-003")?.status).toBe("Paid");
  });
  it("leaves the state unchanged for an unknown employee", () => {
    const before = reducer(undefined, { type: "unknown" });
    const after = reducer(before, markAsPaid("missing"));
    expect(after).toEqual(before);
  });
});