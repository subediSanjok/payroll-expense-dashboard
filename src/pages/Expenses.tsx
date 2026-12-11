import { useState } from "react";
import { Search } from "lucide-react";
import { useAppDispatch, useAppSelector } from "../app/hooks";
import { setExpenseStatus } from "../features/expenses/expensesSlice";
import StatusPill from "../components/StatusPill";

const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
export default function Expenses() {
  const [query, setQuery] = useState("");
  const expenses = useAppSelector(s => s.expenses.items);
  const dispatch = useAppDispatch();
  const filtered = expenses.filter(e => `${e.title} ${e.category}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="page-content"><div className="welcome-row"><div><h2>Expenses</h2><p>Review, approve and track team spending.</p></div><button className="primary-button">＋ Add expense</button></div>
    <section className="panel"><div className="panel-heading"><div><h3>All expenses <span className="count-badge">{expenses.length}</span></h3><p>December 2026 · All departments</p></div>
      <label className="search-box table-search"><Search size={16} /><span className="sr-only">Filter expenses</span><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search expenses..." /></label></div>
      <div className="table-wrap"><table><caption className="sr-only">Expense claims and approval status</caption><thead><tr><th>DESCRIPTION</th><th>CATEGORY</th><th>DATE</th><th>AMOUNT</th><th>STATUS</th><th>ACTION</th></tr></thead><tbody>
      {filtered.map(item => <tr key={item.id}><td><strong>{item.title}</strong><small className="block-muted">{item.id}</small></td><td>{item.category}</td><td>{new Date(`${item.date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</td><td className="amount">{money(item.amount)}</td><td><StatusPill status={item.status} /></td><td>{item.status === "Pending" ? <button className="small-action" onClick={() => dispatch(setExpenseStatus({ id: item.id, status: "Approved" }))}>Approve</button> : <span className="done-label">—</span>}</td></tr>)}
      {filtered.length === 0 && <tr><td colSpan={6} className="empty-state">No expenses found.</td></tr>}</tbody></table></div>
    </section></div>;
}