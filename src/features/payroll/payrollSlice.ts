import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { Employee } from "../../types";

const initialState: { employees: Employee[] } = {
  employees: [
    { id: "EMP-001", name: "Olivia Rhye", role: "Product Designer", initials: "OR", salary: 7200, status: "Paid", department: "Design" },
    { id: "EMP-002", name: "Phoenix Baker", role: "Engineering Lead", initials: "PB", salary: 9800, status: "Paid", department: "Engineering" },
    { id: "EMP-003", name: "Lana Steiner", role: "Marketing Manager", initials: "LS", salary: 6800, status: "Pending", department: "Marketing" },
    { id: "EMP-004", name: "Demi Wilkinson", role: "UX Researcher", initials: "DW", salary: 6400, status: "Paid", department: "Design" },
    { id: "EMP-005", name: "Candice Wu", role: "Frontend Developer", initials: "CW", salary: 8100, status: "Pending", department: "Engineering" }
  ]
};
const payrollSlice = createSlice({
  name: "payroll", initialState, reducers: {
    markAsPaid(state, action: PayloadAction<string>) {
      const employee = state.employees.find(item => item.id === action.payload);
      if (employee) employee.status = "Paid";
    }
  }
});
export const { markAsPaid } = payrollSlice.actions;
export default payrollSlice.reducer;
