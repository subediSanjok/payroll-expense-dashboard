import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { useAppDispatch, useAppSelector } from "../app/hooks";
import { approveExpense, createExpense, deleteExpense, fetchExpenses, updateExpense } from "../features/expenses/expensesSlice";
import { fetchEmployees } from "../features/payroll/payrollSlice";
import { useSearchParams } from "react-router-dom";
import { useReportingPeriod } from "../app/ReportingPeriodContext";
import type { Expense } from "../types";
import StatusPill from "../components/StatusPill";
import PageHeader from "../components/PageHeader";
import SearchField from "../components/SearchField";
import Dialog from "../components/Dialog";
import { nextAvailableId } from "../ids";
import { formatCurrency, isInReportingPeriod, reportingPeriodLabel } from "../reporting";

const emptyExpense: Expense = {
  id: "",
  title: "",
  category: "",
  date: new Date().toISOString().slice(0, 10),
  amount: "0",
  currencyCode: "USD",
  status: "Pending",
  employeeId: null
};

export default function Expenses() {
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(() => searchParams.get("search") ?? "");
  const [editing, setEditing] = useState<Expense | null>(null);
  const [form, setForm] = useState<Expense>(emptyExpense);
  const [isOpen, setIsOpen] = useState(false);
  const expenses = useAppSelector(s => s.expenses.items);
  const loading = useAppSelector(s => s.expenses.loading);
  const employees = useAppSelector(s => s.payroll.employees);
  const error = useAppSelector(s => s.expenses.error);
  const dispatch = useAppDispatch();
  const { period } = useReportingPeriod();

  useEffect(() => {
    dispatch(fetchExpenses());
    dispatch(fetchEmployees());
  }, [dispatch]);
  useEffect(() => { setQuery(searchParams.get("search") ?? ""); }, [searchParams]);
  const closeModal = useCallback(() => setIsOpen(false), []);

  const periodExpenses = expenses.filter(expense => isInReportingPeriod(expense.date, period));
  const filtered = periodExpenses.filter(e =>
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
      <PageHeader
        eyebrow="SPEND MANAGEMENT"
        title="Expenses"
        description="Review, approve and track team spending."
        actions={<button className="primary-button" type="button" onClick={openAdd}><Plus size={16} /> Add expense</button>}
      />
      <section className="panel">
        <div className="panel-heading">
          <div><h3>All expenses <span className="count-badge">{periodExpenses.length}</span></h3><p>{reportingPeriodLabel(period)} · All departments</p></div>
          <SearchField label="Filter expenses" value={query} onChange={setQuery} placeholder="Search expenses..." />
        </div>
        <div className="table-wrap">
          <table>
            <caption className="sr-only">Expense claims and approval status</caption>
            <thead><tr><th>DESCRIPTION</th><th>CATEGORY</th><th>EMPLOYEE</th><th>DATE</th><th>AMOUNT</th><th>STATUS</th><th>ACTION</th></tr></thead>
            <tbody>
              {loading && expenses.length === 0 && <tr><td colSpan={7} className="empty-state">Loading expenses…</td></tr>}
              {error && <tr><td colSpan={7} role="alert" className="empty-state">{error}</td></tr>}
              {filtered.map(item => (
                <tr key={item.id}>
                  <td><strong>{item.title}</strong><small className="block-muted">{item.id}</small></td>
                  <td>{item.category}</td>
                  <td>{item.employeeName ?? "—"}</td>
                  <td>{new Date(`${item.date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</td>
                  <td className="amount">{formatCurrency(item.amount, item.currencyCode ?? "USD")}</td>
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
              {!loading && !error && filtered.length === 0 && <tr><td colSpan={7} className="empty-state">{query ? "No expenses match your search." : "No expense records in this reporting period."}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {isOpen && (
        <Dialog
          title={editing ? "Edit expense" : "Add expense"}
          description={editing ? "Update expense details." : "Record a new employee expense."}
          onClose={closeModal}
        >
          <form className="dialog-form" onSubmit={saveExpense}>
            <div className="form-grid">
              <label>Expense ID<input required readOnly={Boolean(editing)} value={form.id} onChange={e => setForm({ ...form, id: e.target.value.toUpperCase() })} /></label>
              <label>Description<input required value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></label>
              <label>Category<input required value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} /></label>
              <label>Employee<select value={form.employeeId ?? ""} onChange={e => setForm({ ...form, employeeId: e.target.value || null })}><option value="">No employee</option>{employees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}</select></label>
              <label>Date<input required type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></label>
              <label>Amount<input required type="number" min="0" step="0.0001" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></label>
              <label>Currency code<input required maxLength={3} minLength={3} value={form.currencyCode ?? "USD"} onChange={e => setForm({ ...form, currencyCode: e.target.value.toUpperCase() })} /></label>
              <label>Status<select value={form.status} onChange={e => setForm({ ...form, status: e.target.value as Expense["status"] })}><option>Pending</option><option>Approved</option><option>Rejected</option></select></label>
            </div>
            <div className="modal-actions"><button type="button" className="cancel-button" onClick={closeModal}>Cancel</button><button type="submit" className="primary-button">Save expense</button></div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
