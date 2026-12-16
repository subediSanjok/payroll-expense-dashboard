export type Employee = {
  id: string; name: string; role: string; initials: string;
  salary: number; status: "Paid" | "Pending"; department: string;
};
export type Expense = {
  id: string; title: string; category: string; date: string;
  amount: number; status: "Approved" | "Pending" | "Rejected";
  employeeId?: string | null; employeeName?: string | null;
};