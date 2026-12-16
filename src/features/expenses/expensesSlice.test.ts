import reducer, { decideExpense, fetchExpenses } from "./expensesSlice";

describe("expenses reducer", () => {
  it("updates approval status only from the persisted backend decision", () => {
    const loaded = reducer(undefined, fetchExpenses.fulfilled([{
      id: "EXP-203", title: "Figma annual plan", category: "Software",
      date: "2026-12-07", amount: 240, status: "Pending"
    }], "", undefined));
    const state = reducer(loaded, decideExpense.fulfilled({
      id: "EXP-203", title: "Figma annual plan", category: "Software",
      date: "2026-12-07", amount: 240, status: "Approved",
      review: { action: "approved", reviewerName: "Finance", comment: null, reviewedAt: "2026-12-16" }
    }, "", { id: "EXP-203", decision: "Approved", reviewerName: "Finance", comment: "" }));
    expect(state.items.find(item => item.id === "EXP-203")?.status).toBe("Approved");
    expect(state.items.find(item => item.id === "EXP-203")?.review?.reviewerName).toBe("Finance");
  });
});