import reducer, { fetchExpenses, setExpenseStatus } from "./expensesSlice";

describe("expenses reducer", () => {
  it("approves a pending expense", () => {
    const loaded = reducer(undefined, fetchExpenses.fulfilled([{
      id: "EXP-203", title: "Figma annual plan", category: "Software",
      date: "2026-12-07", amount: 240, status: "Pending"
    }], "", undefined));
    const state = reducer(loaded, setExpenseStatus({ id: "EXP-203", status: "Approved" }));
    expect(state.items.find(item => item.id === "EXP-203")?.status).toBe("Approved");
  });
});