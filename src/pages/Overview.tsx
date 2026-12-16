import { ArrowUpRight, ArrowRight, Download } from "lucide-react";
import { Link } from "react-router-dom";
import { useEffect } from "react";
import { useAppSelector } from "../app/hooks";
import { useAppDispatch } from "../app/hooks";
import { fetchEmployees } from "../features/payroll/payrollSlice";
import { fetchExpenses } from "../features/expenses/expensesSlice";
import StatCard from "../components/StatCard";
import StatusPill from "../components/StatusPill";
import { buildOverviewCsv } from "../reports";

const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
const chartColors = ["#786be0", "#82a8ed", "#f1b36d"];
export default function Overview() {
  const dispatch = useAppDispatch();
  const employees = useAppSelector(s => s.payroll.employees);
  const expenses = useAppSelector(s => s.expenses.items);
  useEffect(() => {
    dispatch(fetchEmployees());
    dispatch(fetchExpenses());
  }, [dispatch]);
  const payroll = employees.reduce((sum, item) => sum + item.salary, 0);
  const pending = employees.filter(item => item.status === "Pending").length;
  const expenseTotal = expenses.reduce((sum, item) => sum + item.amount, 0);
  const categoryTotals = expenses.reduce<Record<string, number>>((totals, expense) => {
    totals[expense.category] = (totals[expense.category] ?? 0) + expense.amount;
    return totals;
  }, {});
  const orderedCategories = Object.entries(categoryTotals).sort((a, b) => b[1] - a[1]);
  const chartCategories = orderedCategories.length > 3
    ? [...orderedCategories.slice(0, 2), ["Other", orderedCategories.slice(2).reduce((sum, [, amount]) => sum + amount, 0)] as [string, number]]
    : orderedCategories;
  const exportReport = () => {
    const blob = new Blob([buildOverviewCsv(employees, expenses)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `payday-overview-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };
  return <div className="page-content">
    <div className="welcome-row"><div><h2>Good morning, Jordan <span aria-hidden="true">✦</span></h2><p>Here’s what’s happening with your team today.</p></div>
      <button className="primary-button" onClick={exportReport}><Download size={16} /> Export report</button></div>
    <section className="stats-grid" aria-label="Payroll summary">
      <StatCard label="Total payroll" value={money(payroll)} change="+8.2%" icon="↗" />
      <StatCard label="Active employees" value={String(employees.length).padStart(2, "0")} change="+2 this month" icon="♙" />
      <StatCard label="Pending payments" value={String(pending).padStart(2, "0")} change="Needs attention" positive={false} icon="◷" />
      <StatCard label="Total expenses" value={money(expenseTotal)} change="+4.6%" icon="▤" />
    </section>
    <div className="content-grid">
      <section className="panel payroll-panel">
        <div className="panel-heading"><div><h3>Recent payroll</h3><p>Keep track of your team’s payments</p></div><Link to="/employees" className="text-link">View all <ArrowUpRight size={15} /></Link></div>
        <div className="table-wrap"><table><caption className="sr-only">Recent employee payroll payments</caption><thead><tr><th>EMPLOYEE</th><th>DEPARTMENT</th><th>AMOUNT</th><th>STATUS</th></tr></thead>
          <tbody>{employees.slice(0, 4).map(person => <tr key={person.id}><td><div className="person-cell"><div className="avatar">{person.initials}</div><div><strong>{person.name}</strong><small>{person.role}</small></div></div></td><td>{person.department}</td><td className="amount">{money(person.salary)}</td><td><StatusPill status={person.status} /></td></tr>)}</tbody></table></div>
        <Link to="/employees" className="panel-footer">See all employees <ArrowRight size={15} /></Link>
      </section>
      <section className="panel expense-panel">
        <div className="panel-heading"><div><h3>Expense overview</h3><p>Latest team expenses</p></div><Link to="/expenses" className="text-link">View all <ArrowUpRight size={15} /></Link></div>
        <div className="expense-total"><strong>{money(expenseTotal)}</strong><span>This month</span></div>
        <div className="bar-track" role="img" aria-label={`Expense categories: ${chartCategories.map(([name, amount]) => `${name} ${expenseTotal ? Math.round(amount / expenseTotal * 100) : 0} percent`).join(", ") || "no recorded expenses"}`}>
          {chartCategories.map(([name, amount], index) => <span key={name} className={["bar-travel", "bar-software", "bar-ops"][index]} style={{ width: `${expenseTotal ? amount / expenseTotal * 100 : 0}%`, backgroundColor: chartColors[index] }} />)}
        </div>
        <div className="legend">{chartCategories.map(([name, amount], index) => <span key={name}><i className={`dot ${["dot-purple", "dot-blue", "dot-orange"][index]}`} style={{ backgroundColor: chartColors[index] }} />{name}<b>{expenseTotal ? Math.round(amount / expenseTotal * 100) : 0}%</b></span>)}</div>
        <div className="expense-activity"><h4>Recent activity</h4>{expenses.slice(0, 3).map(item => <div className="activity-row" key={item.id}><div className="activity-icon">↗</div><div><strong>{item.title}</strong><small>{item.category}</small></div><b>{money(item.amount)}</b></div>)}</div>
        <Link to="/expenses" className="panel-footer">Review expenses <ArrowRight size={15} /></Link>
      </section>
    </div>
    <div className="tip-banner"><div className="tip-icon">✦</div><div><strong>Payroll is almost ready</strong><p>{pending} employee payment{pending === 1 ? "" : "s"} still need attention before the next cycle.</p></div><Link to="/employees">Review payroll <ArrowRight size={15} /></Link></div>
  </div>;
}