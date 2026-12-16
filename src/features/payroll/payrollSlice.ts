import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import type { Employee } from "../../types";
import { api } from "../../api";

const initialState: { employees: Employee[]; loading: boolean; error: string | null } = {
  employees: [],
  loading: false,
  error: null
};

export const fetchEmployees = createAsyncThunk("payroll/fetchEmployees", () => api.getEmployees());
export const createEmployee = createAsyncThunk("payroll/createEmployee", (employee: Employee) => api.createEmployee(employee));
export const updateEmployee = createAsyncThunk("payroll/updateEmployee", ({ id, employee }: { id: string; employee: Omit<Employee, "id"> }) => api.updateEmployee(id, employee));
export const deleteEmployee = createAsyncThunk("payroll/deleteEmployee", async (id: string) => {
  await api.deleteEmployee(id);
  return id;
});

const payrollSlice = createSlice({
  name: "payroll", initialState, reducers: {},
  extraReducers: builder => {
    builder
      .addCase(fetchEmployees.pending, state => { state.loading = true; state.error = null; })
      .addCase(fetchEmployees.fulfilled, (state, action) => { state.loading = false; state.employees = action.payload; })
      .addCase(fetchEmployees.rejected, (state, action) => { state.loading = false; state.error = action.error.message ?? "Could not load employees"; })
      .addCase(createEmployee.fulfilled, (state, action) => { state.employees.push(action.payload); })
      .addCase(createEmployee.rejected, (state, action) => { state.error = action.error.message ?? "Could not create employee"; })
      .addCase(updateEmployee.fulfilled, (state, action) => {
        const index = state.employees.findIndex(item => item.id === action.payload.id);
        if (index >= 0) state.employees[index] = action.payload;
      })
      .addCase(updateEmployee.rejected, (state, action) => { state.error = action.error.message ?? "Could not update employee"; })
      .addCase(deleteEmployee.fulfilled, (state, action) => {
        state.employees = state.employees.filter(item => item.id !== action.payload);
      })
      .addCase(deleteEmployee.rejected, (state, action) => { state.error = action.error.message ?? "Could not delete employee"; });
  }
});
export default payrollSlice.reducer;
