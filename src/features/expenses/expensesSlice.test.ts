import reducer, { setExpenseStatus } from "./expensesSlice";

describe("expenses reducer", () => {
  it("approves a pending expense", () => {
    const state = reducer(undefined, setExpenseStatus({ id: "EXP-203", status: "Approved" }));
    expect(state.items.find(item => item.id === "EXP-203")?.status).toBe("Approved");
  });
});