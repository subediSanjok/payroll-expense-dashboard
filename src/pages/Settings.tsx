import { useEffect, useState, type FormEvent } from "react";
import { Check, Pencil, Plus, SlidersHorizontal } from "lucide-react";
import PageHeader from "../components/PageHeader";
import { useReportingPeriod } from "../app/ReportingPeriodContext";
import { api } from "../api";
import type { Department, LegalEntity } from "../types";

function monthOptions() {
  const now = new Date();
  return Array.from({ length: 7 }, (_, index) => {
    const month = new Date(now.getFullYear(), now.getMonth() - index, 1);
    return {
      value: `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`,
      label: new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(month)
    };
  });
}

const emptyEntity = { name: "", countryCode: "", currencyCode: "", timezone: "UTC" };

export default function Settings() {
  const { period, setPeriod } = useReportingPeriod();
  const [entities, setEntities] = useState<LegalEntity[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [entityForm, setEntityForm] = useState(emptyEntity);
  const [editingEntityId, setEditingEntityId] = useState<string | null>(null);
  const [departmentName, setDepartmentName] = useState("");
  const [departmentEntityId, setDepartmentEntityId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function loadOrganization() {
    const [entityRows, departmentRows] = await Promise.all([api.getLegalEntities(), api.getDepartments()]);
    setEntities(entityRows);
    setDepartments(departmentRows);
  }

  useEffect(() => {
    let active = true;
    Promise.all([api.getLegalEntities(), api.getDepartments()])
      .then(([entityRows, departmentRows]) => {
        if (active) {
          setEntities(entityRows);
          setDepartments(departmentRows);
        }
      })
      .catch(reason => {
        if (active) setError(reason instanceof Error ? reason.message : "Could not load organization settings");
      });
    return () => { active = false; };
  }, []);

  async function saveEntity(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const saved = editingEntityId
        ? await api.updateLegalEntity(editingEntityId, entityForm)
        : await api.createLegalEntity(entityForm);
      setEntities(current => editingEntityId
        ? current.map(entity => entity.id === saved.id ? saved : entity)
        : [...current, saved].sort((a, b) => a.name.localeCompare(b.name)));
      setEntityForm(emptyEntity);
      setEditingEntityId(null);
      setNotice(editingEntityId ? "Legal entity updated." : "Legal entity created.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save legal entity");
    }
  }

  async function saveDepartment(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api.createDepartment({ name: departmentName.trim(), legalEntityId: departmentEntityId || null });
      setDepartmentName("");
      await loadOrganization();
      setNotice("Department created.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save department");
    }
  }

  return (
    <div className="page-content">
      <PageHeader
        eyebrow="WORKSPACE"
        title="Settings"
        description="Configure reporting preferences and the organization structure used by payroll."
      />
      {error && <p className="notice-error" role="alert">{error}</p>}
      {notice && <p className="notice-success" role="status">{notice}</p>}
      <section className="settings-card panel">
        <div className="settings-card-heading">
          <span className="settings-icon"><SlidersHorizontal size={19} /></span>
          <div><h3>Reporting preferences</h3><p>These preferences are saved in this browser.</p></div>
        </div>
        <label className="setting-row">
          <span><strong>Default reporting period</strong><small>Changes the period used in Overview and Expenses.</small></span>
          <select value={period} onChange={event => setPeriod(event.target.value as typeof period)} aria-label="Default reporting period">
            <option value="all">All time</option>
            {monthOptions().map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <p className="settings-saved"><Check size={15} /> Your selection is saved automatically.</p>
      </section>

      <section className="panel management-panel">
        <div className="panel-heading">
          <div><h3>Legal entities</h3><p>Country and currency are locked after employees or payroll periods are assigned, protecting existing calculations and history.</p></div>
        </div>
        <form className="inline-form organization-form" onSubmit={saveEntity}>
          <label>Legal name<input required value={entityForm.name} onChange={event => setEntityForm({ ...entityForm, name: event.target.value })} /></label>
          <label>Country code<input required maxLength={2} placeholder="US" value={entityForm.countryCode} onChange={event => setEntityForm({ ...entityForm, countryCode: event.target.value.toUpperCase() })} /></label>
          <label>Payroll currency<input required maxLength={3} placeholder="USD" value={entityForm.currencyCode} onChange={event => setEntityForm({ ...entityForm, currencyCode: event.target.value.toUpperCase() })} /></label>
          <label>Timezone<input required placeholder="America/New_York" value={entityForm.timezone} onChange={event => setEntityForm({ ...entityForm, timezone: event.target.value })} /></label>
          <button type="submit" className="primary-button"><Plus size={15} />{editingEntityId ? "Save entity" : "Add entity"}</button>
          {editingEntityId && <button type="button" className="cancel-button" onClick={() => { setEditingEntityId(null); setEntityForm(emptyEntity); }}>Cancel</button>}
        </form>
        <div className="table-wrap">
          <table>
            <caption className="sr-only">Legal entities</caption>
            <thead><tr><th>LEGAL ENTITY</th><th>COUNTRY</th><th>CURRENCY</th><th>TIMEZONE</th><th>ACTION</th></tr></thead>
            <tbody>
              {entities.map(entity => (
                <tr key={entity.id}>
                  <td><strong>{entity.name}</strong></td><td>{entity.countryCode}</td><td>{entity.currencyCode}</td><td>{entity.timezone}</td>
                  <td><button className="icon-action" type="button" aria-label={`Edit ${entity.name}`} onClick={() => {
                    setEditingEntityId(entity.id);
                    setEntityForm({ name: entity.name, countryCode: entity.countryCode, currencyCode: entity.currencyCode, timezone: entity.timezone });
                  }}><Pencil size={14} /></button></td>
                </tr>
              ))}
              {entities.length === 0 && <tr><td colSpan={5} className="empty-state">No legal entities configured. Existing employees remain unassigned.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel management-panel">
        <div className="panel-heading"><div><h3>Departments</h3><p>Departments can be global or scoped to one legal entity.</p></div></div>
        <form className="inline-form department-form" onSubmit={saveDepartment}>
          <label>Department name<input required value={departmentName} onChange={event => setDepartmentName(event.target.value)} /></label>
          <label>Legal entity
            <select value={departmentEntityId} onChange={event => setDepartmentEntityId(event.target.value)}>
              <option value="">All entities</option>
              {entities.map(entity => <option key={entity.id} value={entity.id}>{entity.name}</option>)}
            </select>
          </label>
          <button type="submit" className="primary-button"><Plus size={15} />Add department</button>
        </form>
        <div className="table-wrap">
          <table>
            <caption className="sr-only">Departments</caption>
            <thead><tr><th>DEPARTMENT</th><th>LEGAL ENTITY</th></tr></thead>
            <tbody>
              {departments.map(department => <tr key={department.id}><td>{department.name}</td><td>{department.legalEntityName ?? "All entities"}</td></tr>)}
              {departments.length === 0 && <tr><td colSpan={2} className="empty-state">No departments configured.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      <section className="settings-note">
        <strong>Payroll compliance boundary</strong>
        <p>This workspace does not provide jurisdictional tax or statutory formulas. Configure and verify applicable rules with qualified local professionals before processing payroll.</p>
      </section>
    </div>
  );
}
