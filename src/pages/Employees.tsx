import { useState } from "react";
import { Search, CheckCircle2 } from "lucide-react";
import { useAppDispatch, useAppSelector } from "../app/hooks";
import { markAsPaid } from "../features/payroll/payrollSlice";
import StatusPill from "../components/StatusPill";

const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
export default function Employees() {
  const [query, setQuery] = useState("");
  const employees = useAppSelector(s => s.payroll.employees);
  const dispatch = useAppDispatch();
  const filtered = employees.filter(e => `${e.name} ${e.department} ${e.role}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="page-content"><div className="welcome-row"><div><h2>People & payroll</h2><p>Manage employee details and monthly payments.</p></div><button className="primary-button"><CheckCircle2 size={16} /> Run payroll</button></div>
    <section className="panel"><div className="panel-heading"><div><h3>All employees <span className="count-badge">{employees.length}</span></h3><p>Your team directory and payment status</p></div>
      <label className="search-box table-search"><Search size={16} /><span className="sr-only">Filter employees</span><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search employees..." /></label></div>
      <div className="table-wrap"><table><caption className="sr-only">Employee payroll directory</caption><thead><tr><th>EMPLOYEE</th><th>DEPARTMENT</th><th>MONTHLY SALARY</th><th>STATUS</th><th>ACTION</th></tr></thead>
      <tbody>{filtered.map(person => <tr key={person.id}><td><div className="person-cell"><div className="avatar">{person.initials}</div><div><strong>{person.name}</strong><small>{person.role}</small></div></div></td><td>{person.department}</td><td className="amount">{money(person.salary)}</td><td><StatusPill status={person.status} /></td><td>{person.status === "Pending" ? <button className="small-action" onClick={() => dispatch(markAsPaid(person.id))}>Mark paid</button> : <span className="done-label">Completed</span>}</td></tr>)}
      {filtered.length === 0 && <tr><td colSpan={5} className="empty-state">No employees match “{query}”.</td></tr>}</tbody></table></div>
    </section></div>;
}