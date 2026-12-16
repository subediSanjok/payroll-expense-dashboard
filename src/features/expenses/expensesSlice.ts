import { createAsyncThunk, createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { Expense } from "../../types";
import { api } from "../../api";

const initialState: { items: Expense[]; loading: boolean; error: string | null } = {
  items: [],
  loading: false,
  error: null
};

export const fetchExpenses = createAsyncThunk("expenses/fetchExpenses", () => api.getExpenses());
export const createExpense = createAsyncThunk("expenses/createExpense", (expense: Expense) => api.createExpense(expense));
export const updateExpense = createAsyncThunk("expenses/updateExpense", ({ id, expense }: { id: string; expense: Omit<Expense, "id" | "employeeName"> }) => api.updateExpense(id, expense));
export const deleteExpense = createAsyncThunk("expenses/deleteExpense", async (id: string) => {
  await api.deleteExpense(id);
  return id;
});
export const approveExpense = createAsyncThunk("expenses/approveExpense", (id: string) => api.approveExpense(id));

const expensesSlice = createSlice({
  name: "expenses", initialState, reducers: {
    setExpenseStatus(state, action: PayloadAction<{ id: string; status: Expense["status"] }>) {
      const expense = state.items.find(item => item.id === action.payload.id);
      if (expense) expense.status = action.payload.status;
    }
  },
  extraReducers: builder => {
    builder
      .addCase(fetchExpenses.pending, state => { state.loading = true; state.error = null; })
      .addCase(fetchExpenses.fulfilled, (state, action) => { state.loading = false; state.items = action.payload; })
      .addCase(fetchExpenses.rejected, (state, action) => { state.loading = false; state.error = action.error.message ?? "Could not load expenses"; })
      .addCase(approveExpense.pending, state => { state.error = null; })
      .addCase(approveExpense.fulfilled, (state, action) => {
        const expense = state.items.find(item => item.id === action.payload.id);
        if (expense) expense.status = action.payload.status;
      })
      .addCase(approveExpense.rejected, (state, action) => { state.error = action.error.message ?? "Could not approve expense"; });
    builder
      .addCase(createExpense.fulfilled, (state, action) => { state.items.unshift(action.payload); })
      .addCase(createExpense.rejected, (state, action) => { state.error = action.error.message ?? "Could not create expense"; })
      .addCase(updateExpense.fulfilled, (state, action) => {
        const index = state.items.findIndex(item => item.id === action.payload.id);
        if (index >= 0) state.items[index] = action.payload;
      })
      .addCase(updateExpense.rejected, (state, action) => { state.error = action.error.message ?? "Could not update expense"; })
      .addCase(deleteExpense.fulfilled, (state, action) => {
        state.items = state.items.filter(item => item.id !== action.payload);
      })
      .addCase(deleteExpense.rejected, (state, action) => { state.error = action.error.message ?? "Could not delete expense"; });
  }
});
export const { setExpenseStatus } = expensesSlice.actions;
export default expensesSlice.reducer;
