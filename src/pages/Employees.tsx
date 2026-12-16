import { useEffect, useState, type FormEvent } from "react";
import { Search, CheckCircle2, Plus, Pencil, Trash2 } from "lucide-react";
import { useAppDispatch, useAppSelector } from "../app/hooks";
import {
  createEmployee,
  deleteEmployee,
  fetchEmployees,
  markEmployeePaid,
  runPayroll,
  updateEmployee
} from "../features/payroll/payrollSlice";
import type { Employee } from "../types";
import StatusPill from "../components/StatusPill";
import { nextAvailableId } from "../ids";

const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);

const emptyEmployee: Employee = {
  id: "",
  name: "",
  role: "",
  initials: "",
  salary: 0,
  status: "Pending",
  department: ""
};

export default function Employees() {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Employee | null>(null);
  const [form, setForm] = useState<Employee>(emptyEmployee);
  const [isOpen, setIsOpen] = useState(false);
  const employees = useAppSelector(s => s.payroll.employees);
  const error = useAppSelector(s => s.payroll.error);
  const dispatch = useAppDispatch();

  useEffect(() => { dispatch(fetchEmployees()); }, [dispatch]);

  const filtered = employees.filter(e =>
    `${e.name} ${e.department} ${e.role}`.toLowerCase().includes(query.toLowerCase())
  );

  function openAdd() {
    setEditing(null);
    setForm({ ...emptyEmployee, id: nextAvailableId("EMP-", employees.map(employee => employee.id)) });
    setIsOpen(true);
  }

  function openEdit(employee: Employee) {
    setEditing(employee);
    setForm({ ...employee });
    setIsOpen(true);
  }

  async function saveEmployee(event: FormEvent) {
    event.preventDefault();
    if (!form.name.trim() || !form.role.trim() || !form.initials.trim() || !form.department.trim()) return;
    const { id, ...fields } = form;
    if (editing) {
      const result = await dispatch(updateEmployee({ id, employee: fields }));
      if (updateEmployee.fulfilled.match(result)) setIsOpen(false);
    } else {
      const result = await dispatch(createEmployee(form));
      if (createEmployee.fulfilled.match(result)) setIsOpen(false);
    }
  }

  async function handleRunPayroll() {
    if (!window.confirm("This demo action marks all pending employee records as paid. It does not transfer money. Continue?")) return;
    const result = await dispatch(runPayroll());
    if (runPayroll.fulfilled.match(result)) {
      window.alert(`${result.payload.updatedCount} employee record${result.payload.updatedCount === 1 ? "" : "s"} marked as paid. No money was transferred.`);
    }
  }

  async function removeEmployee(employee: Employee) {
    if (window.confirm(`Delete ${employee.name}?`)) {
      await dispatch(deleteEmployee(employee.id));
    }
  }

  return (
    <div className="page-content">
      <div className="welcome-row">
        <div><h2>People & payroll</h2><p>Manage employee details and monthly payments.</p></div>
        <div className="welcome-actions">
          <button className="secondary-button" onClick={openAdd}><Plus size={16} /> Add employee</button>
          <button className="primary-button" onClick={handleRunPayroll}><CheckCircle2 size={16} /> Run payroll</button>
        </div>
      </div>
      <section className="panel">
        <div className="panel-heading">
          <div><h3>All employees <span className="count-badge">{employees.length}</span></h3><p>Your team directory and payment status</p></div>
          <label className="search-box table-search">
            <Search size={16} /><span className="sr-only">Filter employees</span>
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search employees..." />
          </label>
        </div>
        <div className="table-wrap">
          <table>
            <caption className="sr-only">Employee payroll directory</caption>
            <thead><tr><th>EMPLOYEE</th><th>DEPARTMENT</th><th>MONTHLY SALARY</th><th>STATUS</th><th>ACTION</th></tr></thead>
            <tbody>
              {error && <tr><td colSpan={5} role="alert" className="empty-state">{error}</td></tr>}
              {filtered.map(person => (
                <tr key={person.id}>
                  <td><div className="person-cell"><div className="avatar">{person.initials}</div><div><strong>{person.name}</strong><small>{person.role}</small></div></div></td>
                  <td>{person.department}</td>
                  <td className="amount">{money(person.salary)}</td>
                  <td><StatusPill status={person.status} /></td>
                  <td>
                    <div className="row-actions">
                      {person.status === "Pending"
                        ? <button className="small-action" onClick={() => { dispatch(markEmployeePaid(person.id)); }}>Mark paid</button>
                        : <span className="done-label">Completed</span>}
                      <button className="icon-action" type="button" aria-label={`Edit ${person.name}`} onClick={() => openEdit(person)}><Pencil size={14} /></button>
                      <button className="icon-action danger" type="button" aria-label={`Delete ${person.name}`} onClick={() => removeEmployee(person)}><Trash2 size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && <tr><td colSpan={5} className="empty-state">No employees match “{query}”.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {isOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) setIsOpen(false); }}>
          <form className="crud-modal" onSubmit={saveEmployee}>
            <div className="modal-heading"><div><h3>{editing ? "Edit employee" : "Add employee"}</h3><p>{editing ? "Update employee payroll details." : "Create a new employee record."}</p></div><button type="button" className="modal-close" onClick={() => setIsOpen(false)} aria-label="Close">×</button></div>
            <div className="form-grid">
              <label>Employee ID<input required readOnly={Boolean(editing)} value={form.id} onChange={e => setForm({ ...form, id: e.target.value.toUpperCase() })} /></label>
              <label>Full name<input required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
              <label>Role<input required value={form.role} onChange={e => setForm({ ...form, role: e.target.value })} /></label>
              <label>Initials<input required maxLength={3} value={form.initials} onChange={e => setForm({ ...form, initials: e.target.value.toUpperCase() })} /></label>
              <label>Department<input required value={form.department} onChange={e => setForm({ ...form, department: e.target.value })} /></label>
              <label>Monthly salary<input required type="number" min="0" value={form.salary} onChange={e => setForm({ ...form, salary: Number(e.target.value) })} /></label>
              <label>Status<select value={form.status} onChange={e => setForm({ ...form, status: e.target.value as Employee["status"] })}><option>Pending</option><option>Paid</option></select></label>
            </div>
            <div className="modal-actions"><button type="button" className="cancel-button" onClick={() => setIsOpen(false)}>Cancel</button><button type="submit" className="primary-button">Save employee</button></div>
          </form>
        </div>
      )}
    </div>
  );
}
