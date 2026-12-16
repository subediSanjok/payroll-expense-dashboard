import { buildFinancialIntelligence } from "./financial-intelligence";
import type { Expense } from "./types";

function expense(overrides: Partial<Expense> & Pick<Expense, "id" | "date" | "title" | "amount" | "category" | "status">): Expense {
  return {
    employeeId: "EMP-1",
    currencyCode: "USD",
    ...overrides
  };
}

it("flags duplicate claims without counting rejected records", () => {
  const expenses = [
    expense({ id: "EXP-1", date: "2026-03-10", title: "Flight", amount: "125.00", category: "Travel", status: "Pending" }),
    expense({ id: "EXP-2", date: "2026-03-10", title: " flight ", amount: "125", category: "Travel", status: "Approved" }),
    expense({ id: "EXP-3", date: "2026-03-10", title: "Flight", amount: "125", category: "Travel", status: "Rejected" })
  ];

  const result = buildFinancialIntelligence(expenses, null, [], "2026-03");

  expect(result.duplicateGroups).toBe(1);
  expect(result.insights.some(insight => insight.title === "Possible duplicate expenses")).toBe(true);
});

it("flags approved expenses above three times the same-currency category median", () => {
  const expenses = [
    expense({ id: "H1", date: "2025-04-04", title: "Meal", amount: "10", category: "Meals", status: "Approved" }),
    expense({ id: "H2", date: "2025-08-04", title: "Meal", amount: "10", category: "Meals", status: "Approved" }),
    expense({ id: "H3", date: "2026-01-04", title: "Meal", amount: "20", category: "Meals", status: "Approved" }),
    expense({ id: "CUR", date: "2026-03-04", title: "Meal", amount: "31", category: "Meals", status: "Approved" }),
    expense({ id: "OTHER-CURRENCY", date: "2025-10-04", title: "Meal", amount: "1000", category: "Meals", status: "Approved", currencyCode: "EUR" })
  ];

  const result = buildFinancialIntelligence(expenses, null, [], "2026-03");

  expect(result.unusualExpenses).toBe(1);
  expect(result.insights.some(insight => insight.id === "outlier:CUR")).toBe(true);
});

it("does not flag an outlier without three historical comparables", () => {
  const expenses = [
    expense({ id: "H1", date: "2026-01-04", title: "Meal", amount: "10", category: "Meals", status: "Approved" }),
    expense({ id: "H2", date: "2026-02-04", title: "Meal", amount: "10", category: "Meals", status: "Approved" }),
    expense({ id: "CUR", date: "2026-03-04", title: "Meal", amount: "1000", category: "Meals", status: "Approved" })
  ];

  expect(buildFinancialIntelligence(expenses, null, [], "2026-03").unusualExpenses).toBe(0);
});
