import { useEffect } from "react";
import { ArrowRight, ArrowUpRight, Clock3, Download, ReceiptText, UsersRound, Wallet } from "lucide-react";
import { Link } from "react-router-dom";
import { useAppDispatch, useAppSelector } from "../app/hooks";
import { useReportingPeriod } from "../app/ReportingPeriodContext";
import { fetchEmployees } from "../features/payroll/payrollSlice";
import { fetchExpenses } from "../features/expenses/expensesSlice";
import StatCard from "../components/StatCard";
import PageHeader from "../components/PageHeader";
import { buildOverviewCsv } from "../reports";
import { formatCurrency, isInReportingPeriod, reportingPeriodLabel } from "../reporting";

const chartColors = ["#7466e8", "#32b8a6", "#f0a35e", "#6a9fe8", "#db76a8"];

export default function Overview() {
  const dispatch = useAppDispatch();
  const employees = useAppSelector(state => state.payroll.employees);
  const expenses = useAppSelector(state => state.expenses.items);
  const { period } = useReportingPeriod();

  useEffect(() => {
    dispatch(fetchEmployees());
    dispatch(fetchExpenses());
  }, [dispatch]);

  const periodExpenses = expenses.filter(expense => isInReportingPeriod(expense.date, period));
  const payrollByCurrency = employees.reduce<Record<string, number>>((totals, employee) => {
    const currency = employee.salaryCurrency ?? "USD";
    totals[currency] = (totals[currency] ?? 0) + employee.salary;
    return totals;
  }, {});
  const payrollCurrencySummary = Object.entries(payrollByCurrency)
    .map(([currency, total]) => formatCurrency(total, currency))
    .join(" · ");
  const payrollValue = Object.keys(payrollByCurrency).length > 1
    ? "Multiple currencies"
    : payrollCurrencySummary || formatCurrency(0);
  const activeEmployees = employees.filter(employee => (employee.employmentStatus ?? "active") === "active").length;
  const expenseTotal = periodExpenses.reduce((sum, expense) => sum + expense.amount, 0);
  const categoryTotals = periodExpenses.reduce<Record<string, number>>((totals, expense) => {
    totals[expense.category] = (totals[expense.category] ?? 0) + expense.amount;
    return totals;
  }, {});
  const orderedCategories = Object.entries(categoryTotals).sort((a, b) => b[1] - a[1]);
  const chartCategories = orderedCategories.length > 4
    ? [...orderedCategories.slice(0, 3), ["Other", orderedCategories.slice(3).reduce((sum, [, amount]) => sum + amount, 0)] as [string, number]]
    : orderedCategories;

  function exportReport() {
    const blob = new Blob([buildOverviewCsv(employees, periodExpenses)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `payday-overview-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="page-content">
      <PageHeader
        eyebrow="YOUR WORKSPACE"
        title="Welcome back, Jordan"
        description={`Here’s your team's financial snapshot for ${reportingPeriodLabel(period).toLowerCase()}.`}
        actions={
          <button className="primary-button" type="button" onClick={exportReport}>
            <Download size={16} aria-hidden="true" /> Export report
          </button>
        }
      />

      <section className="stats-grid" aria-label="Payroll and expense summary">
        <StatCard label="Monthly base payroll" value={payrollValue} detail={payrollCurrencySummary || "No salary records"} icon={<Wallet size={19} />} />
        <StatCard label="Team members" value={String(employees.length).padStart(2, "0")} detail="Employee records" icon={<UsersRound size={19} />} />
        <StatCard label="Active employees" value={String(activeEmployees).padStart(2, "0")} detail="Employment records" icon={<Clock3 size={19} />} />
        <StatCard label="Expenses" value={formatCurrency(expenseTotal)} detail={reportingPeriodLabel(period)} icon={<ReceiptText size={19} />} />
      </section>

      <div className="content-grid">
        <section className="panel data-panel">
          <div className="panel-heading">
            <div><h3>Payroll overview</h3><p>Monthly base salary and employment status by team member</p></div>
            <Link to="/employees" className="text-link">View employees <ArrowUpRight size={15} /></Link>
          </div>
          <div className="table-wrap">
            <table>
              <caption className="sr-only">Employee salary records</caption>
              <thead><tr><th>EMPLOYEE</th><th>DEPARTMENT</th><th>MONTHLY BASE</th><th>EMPLOYMENT</th></tr></thead>
              <tbody>
                {employees.slice(0, 5).map(person => (
                  <tr key={person.id}>
                    <td><div className="person-cell"><div className="avatar">{person.initials}</div><div><strong>{person.name}</strong><small>{person.role}</small></div></div></td>
                    <td>{person.department}</td>
                    <td className="amount">{formatCurrency(person.salary, person.salaryCurrency ?? "USD")}</td>
                    <td><span className={`employment-pill ${(person.employmentStatus ?? "active") === "active" ? "active" : "inactive"}`}>{(person.employmentStatus ?? "active") === "active" ? "Active" : "Inactive"}</span></td>
                  </tr>
                ))}
                {employees.length === 0 && <tr><td colSpan={4} className="empty-state">No employee records yet.</td></tr>}
              </tbody>
            </table>
          </div>
          <Link to="/employees" className="panel-footer">Manage employees <ArrowRight size={15} /></Link>
        </section>

        <section className="panel expense-panel">
          <div className="panel-heading">
            <div><h3>Expense breakdown</h3><p>{reportingPeriodLabel(period)}</p></div>
            <Link to="/expenses" className="text-link">View all <ArrowUpRight size={15} /></Link>
          </div>
          <div className="expense-total"><strong>{formatCurrency(expenseTotal)}</strong><span>total expenses</span></div>
          <div
            className="bar-track"
            role="img"
            aria-label={`Expense categories: ${chartCategories.map(([name, amount]) => `${name} ${expenseTotal ? Math.round(amount / expenseTotal * 100) : 0} percent`).join(", ") || "no recorded expenses"}`}
          >
            {chartCategories.map(([name, amount], index) => (
              <span
                key={name}
                title={`${name}: ${formatCurrency(amount)}`}
                style={{ width: `${expenseTotal ? amount / expenseTotal * 100 : 0}%`, backgroundColor: chartColors[index % chartColors.length] }}
              />
            ))}
          </div>
          <div className="legend">
            {chartCategories.length
              ? chartCategories.map(([name, amount], index) => (
                <span key={name}><i className="dot" style={{ backgroundColor: chartColors[index % chartColors.length] }} />{name}<b>{expenseTotal ? Math.round(amount / expenseTotal * 100) : 0}%</b></span>
              ))
              : <p className="legend-empty">No expenses in this reporting period.</p>}
          </div>
          <div className="expense-activity">
            <h4>Recent expenses</h4>
            {periodExpenses.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3).map(item => (
              <div className="activity-row" key={item.id}>
                <div className="activity-icon" aria-hidden="true"><ReceiptText size={14} /></div>
                <div><strong>{item.title}</strong><small>{item.category}</small></div>
                <b>{formatCurrency(item.amount)}</b>
              </div>
            ))}
            {periodExpenses.length === 0 && <p className="activity-empty">There are no expenses for this period.</p>}
          </div>
          <Link to="/expenses" className="panel-footer">Review expenses <ArrowRight size={15} /></Link>
        </section>
      </div>

      <div className="tip-banner">
        <div className="tip-icon"><Clock3 size={17} /></div>
        <div>
          <strong>Payroll periods and approvals</strong>
          <p>Create a period, inspect calculation snapshots, and track approval decisions.</p>
        </div>
        <Link to="/payroll">Open payroll workspace <ArrowRight size={15} /></Link>
      </div>
    </div>
  );
}
