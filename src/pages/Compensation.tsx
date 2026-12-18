import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CheckCircle2, Pencil, Plus, Trash2 } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import { useAppDispatch, useAppSelector } from "../app/hooks";
import { fetchEmployees } from "../features/payroll/payrollSlice";
import { api } from "../api";
import type { CompensationComponent, Employee } from "../types";
import { formatCurrency } from "../reporting";

type ComponentForm = Omit<CompensationComponent, "id" | "employeeId" | "reviewedBy" | "status">;

function blankForm(currencyCode: string): ComponentForm {
  return {
    code: "",
    name: "",
    componentType: "earning",
    calculationMethod: "fixed",
    amount: "0",
    percentageBasis: null,
    currencyCode,
    frequency: "monthly",
    effectiveFrom: new Date().toISOString().slice(0, 10),
    effectiveTo: null,
    isStatutory: false,
    jurisdictionCode: "",
    sourceUrl: "",
    sourceVerifiedOn: null,
    taxTreatment: "taxable",
    payrollCategory: "allowance"
  };
}

export default function Compensation() {
  const [searchParams, setSearchParams] = useSearchParams();
  const dispatch = useAppDispatch();
  const employees = useAppSelector(state => state.payroll.employees);
  const [employeeId, setEmployeeId] = useState(searchParams.get("employee") ?? "");
  const [components, setComponents] = useState<CompensationComponent[]>([]);
  const [form, setForm] = useState<ComponentForm>(blankForm("USD"));
  const [editingComponentId, setEditingComponentId] = useState<string | null>(null);
  const [reviewerNames, setReviewerNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => { dispatch(fetchEmployees()); }, [dispatch]);
  useEffect(() => {
    const employee = employees.find(item => item.id === employeeId);
    setForm(current => ({ ...current, currencyCode: employee?.salaryCurrency ?? "USD" }));
    if (employeeId) setSearchParams({ employee: employeeId }, { replace: true });
  }, [employeeId, employees, setSearchParams]);

  const employee: Employee | undefined = useMemo(
    () => employees.find(item => item.id === employeeId),
    [employees, employeeId]
  );

  useEffect(() => {
    let active = true;
    if (!employeeId) {
      setComponents([]);
      return () => { active = false; };
    }
    setLoading(true);
    setError(null);
    api.getCompensationComponents(employeeId)
      .then(rows => { if (active) setComponents(rows); })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Could not load compensation"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [employeeId]);

  async function addComponent(event: FormEvent) {
    event.preventDefault();
    if (!employeeId) return;
    setError(null);
    setNotice(null);
    try {
      const payload = {
        ...form,
        code: form.code.trim().toUpperCase(),
        name: form.name.trim(),
        percentageBasis: form.calculationMethod === "percentage" ? form.percentageBasis : null,
        effectiveTo: form.effectiveTo || null,
        jurisdictionCode: form.jurisdictionCode || null,
        sourceUrl: form.sourceUrl || null,
        sourceVerifiedOn: form.sourceVerifiedOn || null
      };
      const saved = editingComponentId
        ? await api.updateCompensationComponent(editingComponentId, payload)
        : await api.createCompensationComponent(employeeId, payload);
      setComponents(current => editingComponentId
        ? current.map(component => component.id === saved.id ? saved : component)
        : [saved, ...current]);
      setEditingComponentId(null);
      setForm(blankForm(employee?.salaryCurrency ?? "USD"));
      setNotice(saved.isStatutory
        ? `${editingComponentId ? "Component updated" : "Statutory component saved"} as draft; payroll will block until it is reviewed.`
        : editingComponentId ? "Compensation component updated." : "Compensation component added.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add compensation component");
    }
  }

  function editComponent(component: CompensationComponent) {
    setEditingComponentId(component.id);
    setForm({
      code: component.code,
      name: component.name,
      componentType: component.componentType,
      calculationMethod: component.calculationMethod,
      amount: component.amount,
      percentageBasis: component.percentageBasis,
      currencyCode: component.currencyCode,
      frequency: component.frequency,
      effectiveFrom: component.effectiveFrom,
      effectiveTo: component.effectiveTo,
      isStatutory: component.isStatutory,
      jurisdictionCode: component.jurisdictionCode,
      sourceUrl: component.sourceUrl,
      sourceVerifiedOn: component.sourceVerifiedOn,
      taxTreatment: component.taxTreatment ?? "taxable",
      payrollCategory: component.payrollCategory ?? "allowance"
    });
  }

  async function reviewComponent(component: CompensationComponent) {
    const reviewerName = reviewerNames[component.id]?.trim();
    if (!reviewerName) {
      setError("Enter the reviewer name before recording a review.");
      return;
    }
    setError(null);
    setNotice(null);
    try {
      const reviewed = await api.reviewCompensationComponent(component.id, reviewerName);
      setComponents(current => current.map(item => item.id === reviewed.id ? reviewed : item));
      setNotice("Review recorded. The reviewer name is self-reported and is not identity-verified.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not record compensation review");
    }
  }

  async function removeComponent(component: CompensationComponent) {
    if (!window.confirm(`Delete ${component.name}? It will no longer be used in future payroll calculations.`)) return;
    setError(null);
    try {
      await api.deleteCompensationComponent(component.id);
      setComponents(current => current.filter(item => item.id !== component.id));
      setNotice("Compensation component deleted.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete compensation component");
    }
  }

  return (
    <div className="page-content">
      <PageHeader
        eyebrow="COMPENSATION"
        title="Compensation components"
        description="Maintain effective-dated earnings, deductions, and employer contributions for each employee."
      />
      {error && <p className="notice-error" role="alert">{error}</p>}
      {notice && <p className="notice-success" role="status">{notice}</p>}
      <section className="panel management-panel">
        <div className="panel-heading"><div><h3>Select employee</h3><p>Base salary is managed in the employee profile.</p></div></div>
        <div className="inline-form">
          <label>Employee
            <select value={employeeId} onChange={event => {
              const nextId = event.target.value;
              const nextEmployee = employees.find(item => item.id === nextId);
              setEditingComponentId(null);
              setForm(blankForm(nextEmployee?.salaryCurrency ?? "USD"));
              setEmployeeId(nextId);
              if (!nextId) setSearchParams({}, { replace: true });
            }}>
              <option value="">Choose an employee</option>
              {employees.map(item => <option key={item.id} value={item.id}>{item.name} · {item.id}</option>)}
            </select>
          </label>
          {employee && <p className="form-note">{employee.legalEntityName ?? "Unassigned"} · {employee.countryCode ?? "Country not configured"} · {formatCurrency(employee.salary, employee.salaryCurrency ?? "USD")} monthly base</p>}
        </div>
      </section>

      {employeeId && (
        <>
          <section className="panel management-panel">
            <div className="panel-heading"><div><h3>Add compensation component</h3><p>Percentage components apply to base salary or gross earnings. Fixed values use the selected frequency.</p></div></div>
            <form className="inline-form compensation-form" onSubmit={addComponent}>
              <label>Code<input required pattern="[A-Za-z0-9_]{2,40}" value={form.code} onChange={event => setForm({ ...form, code: event.target.value.toUpperCase() })} placeholder="MEAL_ALLOWANCE" /></label>
              <label>Name<input required value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} /></label>
              <label>Type<select value={form.componentType} onChange={event => setForm({ ...form, componentType: event.target.value as ComponentForm["componentType"] })}><option value="earning">Earning</option><option value="deduction">Deduction</option><option value="employer_contribution">Employer contribution</option></select></label>
              <label>Calculation<select value={form.calculationMethod} onChange={event => setForm({ ...form, calculationMethod: event.target.value as ComponentForm["calculationMethod"], percentageBasis: event.target.value === "percentage" ? "base_salary" : null })}><option value="fixed">Fixed</option><option value="percentage">Percentage</option></select></label>
              <label>{form.calculationMethod === "percentage" ? "Rate (%)" : `Amount (${form.currencyCode})`}<input required type="number" min="0" max={form.calculationMethod === "percentage" ? 100 : undefined} step="0.0001" value={form.amount} onChange={event => setForm({ ...form, amount: event.target.value })} /></label>
              {form.calculationMethod === "percentage" && <label>Percentage basis<select value={form.percentageBasis ?? "base_salary"} onChange={event => setForm({ ...form, percentageBasis: event.target.value as ComponentForm["percentageBasis"] })}><option value="base_salary">Base salary</option><option value="gross_earnings">Gross earnings</option></select></label>}
              <label>Frequency<select value={form.frequency} onChange={event => setForm({ ...form, frequency: event.target.value as ComponentForm["frequency"] })}><option value="monthly">Monthly</option><option value="one_time">One-time</option></select></label>
              <label>Effective from<input required type="date" value={form.effectiveFrom} onChange={event => setForm({ ...form, effectiveFrom: event.target.value })} /></label>
              <label>Effective to<input type="date" value={form.effectiveTo ?? ""} onChange={event => setForm({ ...form, effectiveTo: event.target.value || null })} /></label>
              {form.componentType === "earning" && <label>Tax treatment
                <select value={form.taxTreatment ?? "taxable"} onChange={event => setForm({ ...form, taxTreatment: event.target.value as ComponentForm["taxTreatment"] })}>
                  <option value="taxable">Taxable</option>
                  <option value="non_taxable">Non-taxable</option>
                  <option value="exempt">Exempt</option>
                  <option value="statutory_employee">Statutory employee</option>
                  <option value="statutory_employer">Statutory employer</option>
                </select>
              </label>}
              <label>Payroll category
                <select value={form.payrollCategory ?? "allowance"} onChange={event => setForm({ ...form, payrollCategory: event.target.value as ComponentForm["payrollCategory"] })}>
                  <option value="allowance">Allowance</option>
                  <option value="overtime">Overtime</option>
                  <option value="bonus">Bonus</option>
                  <option value="deduction">Deduction</option>
                  <option value="employer_contribution">Employer contribution</option>
                  <option value="adjustment">Adjustment</option>
                  <option value="final_settlement">Final settlement</option>
                  <option value="base_salary">Base salary</option>
                </select>
              </label>
              <label className="checkbox-field"><input type="checkbox" checked={form.isStatutory} onChange={event => setForm({ ...form, isStatutory: event.target.checked })} />Statutory component</label>
              {form.isStatutory && <>
                <label>Jurisdiction code<input required maxLength={2} placeholder="e.g. US" value={form.jurisdictionCode ?? ""} onChange={event => setForm({ ...form, jurisdictionCode: event.target.value.toUpperCase() })} /></label>
                <label>Official source URL<input required type="url" pattern="https://.*" placeholder="https://..." value={form.sourceUrl ?? ""} onChange={event => setForm({ ...form, sourceUrl: event.target.value })} /></label>
                <label>Source checked on<input required type="date" value={form.sourceVerifiedOn ?? ""} onChange={event => setForm({ ...form, sourceVerifiedOn: event.target.value || null })} /></label>
              </>}
              <button type="submit" className="primary-button">{editingComponentId ? <Pencil size={14} /> : <Plus size={15} />}{editingComponentId ? "Save changes" : "Add component"}</button>
              {editingComponentId && <button type="button" className="cancel-button" onClick={() => { setEditingComponentId(null); setForm(blankForm(employee?.salaryCurrency ?? "USD")); }}>Cancel edit</button>}
            </form>
            <p className="form-note">Statutory rates are not supplied by this application. Source details and a reviewer name are recorded as user attestations; they do not prove source authority, identity, or legal compliance.</p>
          </section>

          <section className="panel management-panel">
            <div className="panel-heading"><div><h3>Compensation history</h3><p>Base salary and component effective dates are retained for period calculations.</p></div></div>
            <div className="table-wrap">
              <table>
                <caption className="sr-only">Employee compensation components</caption>
                <thead><tr><th>COMPONENT</th><th>TYPE / BASIS</th><th>VALUE</th><th>EFFECTIVE</th><th>REVIEW / ACTION</th></tr></thead>
                <tbody>
                  {components.map(component => (
                    <tr key={component.id}>
                      <td><strong>{component.name}</strong><small className="table-subtext">{component.code}{component.isStatutory ? " · statutory" : ""}</small></td>
                      <td>{component.componentType.replace("_", " ")} · {component.calculationMethod}{component.percentageBasis ? ` of ${component.percentageBasis.replace("_", " ")}` : ""}</td>
                      <td>{component.calculationMethod === "percentage" ? `${component.amount}%` : formatCurrency(component.amount, component.currencyCode)}<small className="table-subtext">{component.frequency.replace("_", " ")}</small></td>
                      <td>{component.effectiveFrom}{component.effectiveTo ? ` – ${component.effectiveTo}` : " onward"}</td>
                      <td>
                        <div className="row-actions">
                          {component.code !== "BASE_SALARY" && <button className="icon-action" type="button" aria-label={`Edit ${component.name}`} onClick={() => editComponent(component)}><Pencil size={14} /></button>}
                          {component.isStatutory && component.status !== "reviewed" ? <>
                            <input className="reviewer-input" aria-label={`Reviewer name for ${component.name}`} placeholder="Reviewer name" value={reviewerNames[component.id] ?? ""} onChange={event => setReviewerNames({ ...reviewerNames, [component.id]: event.target.value })} />
                            <button className="small-action" type="button" onClick={() => reviewComponent(component)}><CheckCircle2 size={13} />Review</button>
                          </> : <span className={`employment-pill ${component.status === "reviewed" ? "active" : "inactive"}`}>{component.status === "reviewed" ? "Reviewed · self-reported" : component.status}</span>}
                          {component.code !== "BASE_SALARY" && <button className="icon-action danger" type="button" aria-label={`Delete ${component.name}`} onClick={() => removeComponent(component)}><Trash2 size={14} /></button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {loading && <tr><td colSpan={5} className="empty-state">Loading compensation…</td></tr>}
                  {!loading && components.length === 0 && <tr><td colSpan={5} className="empty-state">No additional compensation components.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
