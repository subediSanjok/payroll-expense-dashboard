import { useEffect, useState, type FormEvent } from "react";
import { Search, Plus, Pencil, Trash2 } from "lucide-react";
import { useAppDispatch, useAppSelector } from "../app/hooks";
import { approveExpense, createExpense, deleteExpense, fetchExpenses, updateExpense } from "../features/expenses/expensesSlice";
import { fetchEmployees } from "../features/payroll/payrollSlice";
import type { Expense } from "../types";
import StatusPill from "../components/StatusPill";
import { nextAvailableId } from "../ids";

const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);

const emptyExpense: Expense = {
  id: "",
  title: "",
  category: "",
  date: new Date().toISOString().slice(0, 10),
  amount: 0,
  status: "Pending",
  employeeId: null
};

export default function Expenses() {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Expense | null>(null);
  const [form, setForm] = useState<Expense>(emptyExpense);
  const [isOpen, setIsOpen] = useState(false);
  const expenses = useAppSelector(s => s.expenses.items);
  const employees = useAppSelector(s => s.payroll.employees);
  const error = useAppSelector(s => s.expenses.error);
  const dispatch = useAppDispatch();

  useEffect(() => {
    dispatch(fetchExpenses());
    dispatch(fetchEmployees());
  }, [dispatch]);

  const filtered = expenses.filter(e =>
    `${e.title} ${e.category} ${e.employeeName ?? ""}`.toLowerCase().includes(query.toLowerCase())
  );

  function openAdd() {
    setEditing(null);
    setForm({ ...emptyExpense, id: nextAvailableId("EXP-", expenses.map(expense => expense.id), 201) });
    setIsOpen(true);
  }

  function openEdit(expense: Expense) {
    setEditing(expense);
    setForm({ ...expense });
    setIsOpen(true);
  }

  async function saveExpense(event: FormEvent) {
    event.preventDefault();
    if (!form.title.trim() || !form.category.trim()) return;
    const { id, employeeName, ...fields } = form;
    if (editing) {
      const result = await dispatch(updateExpense({ id, expense: fields }));
      if (updateExpense.fulfilled.match(result)) setIsOpen(false);
    } else {
      const result = await dispatch(createExpense(form));
      if (createExpense.fulfilled.match(result)) setIsOpen(false);
    }
  }

  async function removeExpense(expense: Expense) {
    if (window.confirm(`Delete ${expense.title}?`)) {
      await dispatch(deleteExpense(expense.id));
    }
  }

  return (
    <div className="page-content">
      <div className="welcome-row">
        <div><h2>Expenses</h2><p>Review, approve and track team spending.</p></div>
        <button className="primary-button" onClick={openAdd}><Plus size={16} /> Add expense</button>
      </div>
      <section className="panel">
        <div className="panel-heading">
          <div><h3>All expenses <span className="count-badge">{expenses.length}</span></h3><p>December 2026 · All departments</p></div>
          <label className="search-box table-search"><Search size={16} /><span className="sr-only">Filter expenses</span><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search expenses..." /></label>
        </div>
        <div className="table-wrap">
          <table>
            <caption className="sr-only">Expense claims and approval status</caption>
            <thead><tr><th>DESCRIPTION</th><th>CATEGORY</th><th>EMPLOYEE</th><th>DATE</th><th>AMOUNT</th><th>STATUS</th><th>ACTION</th></tr></thead>
            <tbody>
              {error && <tr><td colSpan={7} role="alert" className="empty-state">{error}</td></tr>}
              {filtered.map(item => (
                <tr key={item.id}>
                  <td><strong>{item.title}</strong><small className="block-muted">{item.id}</small></td>
                  <td>{item.category}</td>
                  <td>{item.employeeName ?? "—"}</td>
                  <td>{new Date(`${item.date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</td>
                  <td className="amount">{money(item.amount)}</td>
                  <td><StatusPill status={item.status} /></td>
                  <td>
                    <div className="row-actions">
                      {item.status === "Pending"
                        ? <button className="small-action" onClick={() => { dispatch(approveExpense(item.id)); }}>Approve</button>
                        : null}
                      <button className="icon-action" type="button" aria-label={`Edit ${item.title}`} onClick={() => openEdit(item)}><Pencil size={14} /></button>
                      <button className="icon-action danger" type="button" aria-label={`Delete ${item.title}`} onClick={() => removeExpense(item)}><Trash2 size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && <tr><td colSpan={7} className="empty-state">No expenses found.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {isOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) setIsOpen(false); }}>
          <form className="crud-modal" onSubmit={saveExpense}>
            <div className="modal-heading"><div><h3>{editing ? "Edit expense" : "Add expense"}</h3><p>{editing ? "Update expense details." : "Record a new employee expense."}</p></div><button type="button" className="modal-close" onClick={() => setIsOpen(false)} aria-label="Close">×</button></div>
            <div className="form-grid">
              <label>Expense ID<input required readOnly={Boolean(editing)} value={form.id} onChange={e => setForm({ ...form, id: e.target.value.toUpperCase() })} /></label>
              <label>Description<input required value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></label>
              <label>Category<input required value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} /></label>
              <label>Employee<select value={form.employeeId ?? ""} onChange={e => setForm({ ...form, employeeId: e.target.value || null })}><option value="">No employee</option>{employees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}</select></label>
              <label>Date<input required type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></label>
              <label>Amount<input required type="number" min="0" step="0.01" value={form.amount} onChange={e => setForm({ ...form, amount: Number(e.target.value) })} /></label>
              <label>Status<select value={form.status} onChange={e => setForm({ ...form, status: e.target.value as Expense["status"] })}><option>Pending</option><option>Approved</option><option>Rejected</option></select></label>
            </div>
            <div className="modal-actions"><button type="button" className="cancel-button" onClick={() => setIsOpen(false)}>Cancel</button><button type="submit" className="primary-button">Save expense</button></div>
          </form>
        </div>
      )}
    </div>
  );
}
