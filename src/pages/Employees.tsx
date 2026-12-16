import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Banknote, Plus, Pencil, Trash2 } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { useAppDispatch, useAppSelector } from "../app/hooks";
import { api } from "../api";
import {
  createEmployee,
  deleteEmployee,
  fetchEmployees,
  updateEmployee
} from "../features/payroll/payrollSlice";
import type { Department, Employee, LegalEntity } from "../types";
import PageHeader from "../components/PageHeader";
import SearchField from "../components/SearchField";
import Dialog from "../components/Dialog";
import { nextAvailableId } from "../ids";
import { formatCurrency } from "../reporting";

const today = new Date().toISOString().slice(0, 10);
const emptyEmployee: Employee = {
  id: "",
  name: "",
  role: "",
  initials: "",
  salary: 0,
  status: "Pending",
  department: "",
  countryCode: "",
  legalEntityId: "",
  departmentId: "",
  employmentStatus: "active",
  salaryCurrency: "USD",
  startDate: "",
  endDate: "",
  salaryEffectiveFrom: today
};

export default function Employees() {
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(() => searchParams.get("search") ?? "");
  const [editing, setEditing] = useState<Employee | null>(null);
  const [form, setForm] = useState<Employee>(emptyEmployee);
  const [isOpen, setIsOpen] = useState(false);
  const [entities, setEntities] = useState<LegalEntity[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [configurationError, setConfigurationError] = useState<string | null>(null);
  const employees = useAppSelector(s => s.payroll.employees);
  const loading = useAppSelector(s => s.payroll.loading);
  const error = useAppSelector(s => s.payroll.error);
  const dispatch = useAppDispatch();

  useEffect(() => { dispatch(fetchEmployees()); }, [dispatch]);
  useEffect(() => {
    let active = true;
    Promise.all([api.getLegalEntities(), api.getDepartments()])
      .then(([nextEntities, nextDepartments]) => {
        if (!active) return;
        setEntities(nextEntities);
        setDepartments(nextDepartments);
      })
      .catch(reason => {
        if (active) setConfigurationError(reason instanceof Error ? reason.message : "Could not load organization settings");
      });
    return () => { active = false; };
  }, []);
  useEffect(() => { setQuery(searchParams.get("search") ?? ""); }, [searchParams]);
  const closeModal = useCallback(() => setIsOpen(false), []);

  const selectedEntity = entities.find(entity => entity.id === form.legalEntityId);
  const availableDepartments = useMemo(
    () => departments.filter(department => !department.legalEntityId || department.legalEntityId === form.legalEntityId),
    [departments, form.legalEntityId]
  );
  const filtered = employees.filter(employee =>
    `${employee.name} ${employee.department} ${employee.role} ${employee.legalEntityName ?? ""}`.toLowerCase().includes(query.toLowerCase())
  );

  function openAdd() {
    setEditing(null);
    setForm({ ...emptyEmployee, id: nextAvailableId("EMP-", employees.map(employee => employee.id)) });
    setIsOpen(true);
  }

  function openEdit(employee: Employee) {
    setEditing(employee);
    setForm({
      ...emptyEmployee,
      ...employee,
      salaryEffectiveFrom: today
    });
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

  async function removeEmployee(employee: Employee) {
    if (window.confirm(`Delete ${employee.name}?`)) {
      await dispatch(deleteEmployee(employee.id));
    }
  }

  return (
    <div className="page-content">
      <PageHeader
        eyebrow="WORKFORCE"
        title="Employees"
        description="Manage employment, organization assignments, and salary records."
        actions={
          <div className="welcome-actions">
            <Link className="secondary-button" to="/payroll"><Banknote size={16} /> Payroll workspace</Link>
            <button className="primary-button" type="button" onClick={openAdd}><Plus size={16} /> Add employee</button>
          </div>
        }
      />
      <section className="panel">
        <div className="panel-heading">
          <div><h3>Employee directory <span className="count-badge">{employees.length}</span></h3><p>Employment status and assigned legal entity</p></div>
          <SearchField label="Filter employees" value={query} onChange={setQuery} placeholder="Search employees..." />
        </div>
        <div className="table-wrap">
          <table>
            <caption className="sr-only">Employee directory</caption>
            <thead><tr><th>EMPLOYEE</th><th>ENTITY / DEPARTMENT</th><th>MONTHLY BASE</th><th>EMPLOYMENT</th><th>ACTION</th></tr></thead>
            <tbody>
              {loading && employees.length === 0 && <tr><td colSpan={5} className="empty-state">Loading employees…</td></tr>}
              {error && <tr><td colSpan={5} role="alert" className="empty-state">{error}</td></tr>}
              {configurationError && <tr><td colSpan={5} role="alert" className="empty-state">{configurationError}</td></tr>}
              {filtered.map(person => (
                <tr key={person.id}>
                  <td><div className="person-cell"><div className="avatar">{person.initials}</div><div><strong>{person.name}</strong><small>{person.role} · {person.id}</small></div></div></td>
                  <td>{person.legalEntityName ?? "Unassigned"}<small className="table-subtext">{person.department || "No department"}</small></td>
                  <td className="amount">{formatCurrency(person.salary, person.salaryCurrency ?? "USD")}</td>
                  <td><span className={`employment-pill ${person.employmentStatus === "inactive" ? "inactive" : "active"}`}>{person.employmentStatus === "inactive" ? "Inactive" : "Active"}</span></td>
                  <td>
                    <div className="row-actions">
                      <Link className="small-action" to={`/compensation?employee=${encodeURIComponent(person.id)}`}>Compensation</Link>
                      <button className="icon-action" type="button" aria-label={`Edit ${person.name}`} onClick={() => openEdit(person)}><Pencil size={14} /></button>
                      <button className="icon-action danger" type="button" aria-label={`Delete ${person.name}`} onClick={() => removeEmployee(person)}><Trash2 size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && !error && !configurationError && filtered.length === 0 && <tr><td colSpan={5} className="empty-state">{query ? `No employees match “${query}”.` : "No employee records yet."}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {isOpen && (
        <Dialog
          title={editing ? "Edit employee" : "Add employee"}
          description="Employee salary is the monthly base amount; additional compensation is managed separately."
          onClose={closeModal}
        >
          <form className="dialog-form" onSubmit={saveEmployee}>
            <div className="form-grid">
              <label>Employee ID<input required readOnly={Boolean(editing)} value={form.id} onChange={e => setForm({ ...form, id: e.target.value.toUpperCase() })} /></label>
              <label>Full name<input required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
              <label>Role<input required value={form.role} onChange={e => setForm({ ...form, role: e.target.value })} /></label>
              <label>Initials<input required maxLength={3} value={form.initials} onChange={e => setForm({ ...form, initials: e.target.value.toUpperCase() })} /></label>
              <label>Department
                <select value={form.departmentId ?? ""} onChange={e => {
                  const department = departments.find(item => item.id === e.target.value);
                  setForm({ ...form, departmentId: department?.id ?? "", department: department?.name ?? "" });
                }}>
                  <option value="">Select department</option>
                  {availableDepartments.map(department => <option key={department.id} value={department.id}>{department.name}</option>)}
                </select>
                <input aria-label="Department name" placeholder="Or enter department name" value={form.department} onChange={e => setForm({ ...form, department: e.target.value, departmentId: "" })} />
              </label>
              <label>Legal entity
                <select value={form.legalEntityId ?? ""} onChange={e => {
                  const entity = entities.find(item => item.id === e.target.value);
                  setForm({ ...form, legalEntityId: entity?.id ?? "", salaryCurrency: entity?.currencyCode ?? form.salaryCurrency, countryCode: entity?.countryCode ?? form.countryCode });
                }}>
                  <option value="">Unassigned</option>
                  {entities.map(entity => <option key={entity.id} value={entity.id}>{entity.name} · {entity.countryCode}</option>)}
                </select>
              </label>
              <label>Country code<input maxLength={2} placeholder="e.g. US" value={form.countryCode ?? ""} onChange={e => setForm({ ...form, countryCode: e.target.value.toUpperCase() })} /></label>
              <label>Monthly base salary<input required type="number" min="0" step="0.01" value={form.salary} onChange={e => setForm({ ...form, salary: Number(e.target.value) })} /></label>
              <label>Salary currency<input required maxLength={3} disabled={Boolean(selectedEntity)} value={form.salaryCurrency ?? "USD"} onChange={e => setForm({ ...form, salaryCurrency: e.target.value.toUpperCase() })} /></label>
              <label>Salary effective from<input required type="date" value={form.salaryEffectiveFrom ?? today} onChange={e => setForm({ ...form, salaryEffectiveFrom: e.target.value })} /></label>
              <label>Employment status<select value={form.employmentStatus ?? "active"} onChange={e => setForm({ ...form, employmentStatus: e.target.value as Employee["employmentStatus"] })}><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
              <label>Hire date<input type="date" value={form.startDate ?? ""} onChange={e => setForm({ ...form, startDate: e.target.value })} /></label>
              <label>End date<input type="date" value={form.endDate ?? ""} onChange={e => setForm({ ...form, endDate: e.target.value })} /></label>
            </div>
            <p className="form-note">{selectedEntity ? `Payroll currency follows ${selectedEntity.name}.` : "Employees can remain unassigned until legal-entity configuration is complete."} The legacy Paid/Pending field is retained for existing records only.</p>
            <div className="modal-actions"><button type="button" className="cancel-button" onClick={closeModal}>Cancel</button><button type="submit" className="primary-button">Save employee</button></div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
