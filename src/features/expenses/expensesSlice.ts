import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { Expense } from "../../types";

const initialState: { items: Expense[] } = {
  items: [
    { id: "EXP-204", title: "Team offsite lunch", category: "Travel & meals", date: "2026-12-08", amount: 480, status: "Approved" },
    { id: "EXP-203", title: "Figma annual plan", category: "Software", date: "2026-12-07", amount: 240, status: "Pending" },
    { id: "EXP-202", title: "Client workshop travel", category: "Travel & meals", date: "2026-12-05", amount: 365, status: "Approved" },
    { id: "EXP-201", title: "Office supplies", category: "Operations", date: "2026-12-03", amount: 128, status: "Pending" }
  ]
};
const expensesSlice = createSlice({
  name: "expenses", initialState, reducers: {
    setExpenseStatus(state, action: PayloadAction<{ id: string; status: Expense["status"] }>) {
      const expense = state.items.find(item => item.id === action.payload.id);
      if (expense) expense.status = action.payload.status;
    }
  }
});
export const { setExpenseStatus } = expensesSlice.actions;
export default expensesSlice.reducer;
