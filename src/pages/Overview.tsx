import { ArrowUpRight, ArrowRight, Download } from "lucide-react";
import { Link } from "react-router-dom";
import { useAppSelector } from "../app/hooks";
import StatCard from "../components/StatCard";
import StatusPill from "../components/StatusPill";

const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
export default function Overview() {
  const employees = useAppSelector(s => s.payroll.employees);
  const expenses = useAppSelector(s => s.expenses.items);
  const payroll = employees.reduce((sum, item) => sum + item.salary, 0);
  const pending = employees.filter(item => item.status === "Pending").length;
  const expenseTotal = expenses.reduce((sum, item) => sum + item.amount, 0);
  return <div className="page-content">
    <div className="welcome-row"><div><h2>Good morning, Jordan <span aria-hidden="true">✦</span></h2><p>Here’s what’s happening with your team today.</p></div>
      <button className="primary-button"><Download size={16} /> Export report</button></div>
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
        <div className="bar-track" role="img" aria-label="Expense categories: travel 62 percent, software 25 percent, operations 13 percent"><span className="bar-travel" /><span className="bar-software" /><span className="bar-ops" /></div>
        <div className="legend"><span><i className="dot dot-purple" />Travel & meals <b>62%</b></span><span><i className="dot dot-blue" />Software <b>25%</b></span><span><i className="dot dot-orange" />Operations <b>13%</b></span></div>
        <div className="expense-activity"><h4>Recent activity</h4>{expenses.slice(0, 3).map(item => <div className="activity-row" key={item.id}><div className="activity-icon">↗</div><div><strong>{item.title}</strong><small>{item.category}</small></div><b>{money(item.amount)}</b></div>)}</div>
        <Link to="/expenses" className="panel-footer">Review expenses <ArrowRight size={15} /></Link>
      </section>
    </div>
    <div className="tip-banner"><div className="tip-icon">✦</div><div><strong>Payroll is almost ready</strong><p>{pending} employee payment{pending === 1 ? "" : "s"} still need attention before the next cycle.</p></div><Link to="/employees">Review payroll <ArrowRight size={15} /></Link></div>
  </div>;
}