import { configureStore } from "@reduxjs/toolkit";
import payrollReducer from "../features/payroll/payrollSlice";
import expensesReducer from "../features/expenses/expensesSlice";

export const store = configureStore({
  reducer: { payroll: payrollReducer, expenses: expensesReducer }
});
export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
