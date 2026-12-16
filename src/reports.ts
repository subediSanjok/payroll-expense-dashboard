import type { Employee, Expense } from "./types";

function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function buildOverviewCsv(employees: Employee[], expenses: Expense[]): string {
  const rows: Array<Array<string | number>> = [
    ["Record type", "ID", "Employee or expense", "Department or category", "Date", "Amount", "Currency", "Status"],
    ...employees.map(employee => [
      "Payroll",
      employee.id,
      employee.name,
      employee.department,
      "",
      employee.salary,
      employee.salaryCurrency ?? "USD",
      employee.employmentStatus ?? "active"
    ]),
    ...expenses.map(expense => [
      "Expense",
      expense.id,
      expense.title,
      expense.category,
      expense.date,
      expense.amount,
      expense.currencyCode ?? "USD",
      expense.status
    ])
  ];

  return rows.map(row => row.map(csvCell).join(",")).join("\r\n");
}
