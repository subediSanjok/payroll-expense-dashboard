import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, ClipboardList, Plus, RotateCw, Send, XCircle } from "lucide-react";
import PageHeader from "../components/PageHeader";
import StatusPill from "../components/StatusPill";
import { api } from "../api";
import type { LegalEntity, PayrollFrequency, PayrollPeriod } from "../types";
import { formatCurrency, sumMoney } from "../reporting";

type PeriodForm = {
  legalEntityId: string;
  name: string;
  frequency: PayrollFrequency;
  startDate: string;
  endDate: string;
  payDate: string;
};

const emptyPeriod: PeriodForm = {
  legalEntityId: "",
  name: "",
  frequency: "monthly",
  startDate: "",
  endDate: "",
  payDate: ""
};

function statusLabel(status: PayrollPeriod["status"]) {
  return ({
    draft: "Draft",
    pending_approval: "Pending approval",
    approved: "Approved",
    rejected: "Rejected"
  })[status];
}

export default function Payroll() {
  const [entities, setEntities] = useState<LegalEntity[]>([]);
  const [periods, setPeriods] = useState<PayrollPeriod[]>([]);
  const [history, setHistory] = useState<PayrollPeriod[]>([]);
  const [form, setForm] = useState<PeriodForm>(emptyPeriod);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<PayrollPeriod | null>(null);
  const [batchId, setBatchId] = useState("");
  const [actorName, setActorName] = useState("");
  const [comment, setComment] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadWorkspace = useCallback(async () => {
    const [entityRows, periodRows, historyRows] = await Promise.all([
      api.getLegalEntities(),
      api.getPayrollPeriods(),
      api.getPayrollHistory()
    ]);
    setEntities(entityRows);
    setPeriods(periodRows);
    setHistory(historyRows);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([api.getLegalEntities(), api.getPayrollPeriods(), api.getPayrollHistory()])
      .then(([entityRows, periodRows, historyRows]) => {
        if (!active) return;
        setEntities(entityRows);
        setPeriods(periodRows);
        setHistory(historyRows);
        if (!form.legalEntityId && entityRows[0]) setForm(current => ({ ...current, legalEntityId: entityRows[0].id }));
      })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Could not load payroll workspace"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    if (!selectedId) {
      setDetail(null);
      return () => { active = false; };
    }
    setError(null);
    api.getPayrollPeriod(selectedId)
      .then(period => { if (active) setDetail(period); })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Could not load payroll period"); });
    return () => { active = false; };
  }, [selectedId]);

  async function refreshPeriod(id: string) {
    const [updated, periodRows, historyRows] = await Promise.all([
      api.getPayrollPeriod(id),
      api.getPayrollPeriods(),
      api.getPayrollHistory()
    ]);
    setDetail(updated);
    setPeriods(periodRows);
    setHistory(historyRows);
  }

  async function createPeriod(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const saved = await api.createPayrollPeriod(form);
      setForm(current => ({ ...emptyPeriod, legalEntityId: current.legalEntityId }));
      setPeriods(current => [saved, ...current]);
      setSelectedId(saved.id);
      setDetail(saved);
      setNotice("Draft payroll period created. Calculate it to review employee-level snapshots.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create payroll period");
    } finally {
      setBusy(false);
    }
  }

  async function calculate() {
    if (!selectedId) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await refreshPeriod(await api.calculatePayrollPeriod(selectedId).then(result => result.id));
      setNotice("Payroll calculated from effective-dated compensation. Review the snapshots before submission.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not calculate payroll");
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!selectedId) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const updated = await api.submitPayrollPeriod(selectedId, actorName, comment || undefined);
      await loadWorkspace();
      setDetail(updated);
      setNotice("Payroll period submitted for approval.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not submit payroll");
    } finally {
      setBusy(false);
    }
  }

  async function decide(decision: "approve" | "reject") {
    if (!selectedId) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const updated = decision === "approve"
        ? await api.approvePayrollPeriod(selectedId, actorName, comment || undefined)
        : await api.rejectPayrollPeriod(selectedId, actorName, comment);
      await loadWorkspace();
      setDetail(updated);
      setNotice(decision === "approve" ? "Payroll approval recorded." : "Payroll period rejected with the stated reason.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not record payroll decision");
    } finally {
      setBusy(false);
    }
  }

  async function prepareBatch() {
    if (!selectedId) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const saved = await api.preparePayrollBatch(selectedId);
      setBatchId(String(saved.id));
      setNotice("Payroll batch prepared. It must be locked before submission.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not prepare payroll batch");
    } finally {
      setBusy(false);
    }
  }

  async function controlBatch(action: "lock" | "submit" | "approve" | "reject") {
    if (!batchId) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      if (action === "lock") await api.lockPayrollBatch(batchId);
      if (action === "submit") await api.submitPayrollBatch(batchId);
      if (action === "approve") await api.approvePayrollBatch(batchId, comment || undefined);
      if (action === "reject") await api.rejectPayrollBatch(batchId, comment);
      setNotice(`Payroll batch ${action === "submit" ? "submitted" : action === "reject" ? "rejected" : `${action}ed`}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : `Could not ${action} payroll batch`);
    } finally {
      setBusy(false);
    }
  }

  async function downloadSandboxFile() {
    if (!batchId) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const result = await api.generateSandboxPaymentFile(batchId);
      const fileName = String(result.file.file_name ?? `sandbox-salary-${batchId}.csv`);
      const blob = new Blob([result.content], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);
      setNotice("Sandbox payment file generated. It is not a bank-authorized payment instruction.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not generate sandbox payment file");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-content">
      <PageHeader
        eyebrow="PAYROLL OPERATIONS"
        title="Payroll periods"
        description="Create period snapshots, review calculations, and record approval decisions. No bank payments are initiated."
      />
      {error && <p className="notice-error" role="alert">{error}</p>}
      {notice && <p className="notice-success" role="status">{notice}</p>}

      <section className="panel management-panel">
        <div className="panel-heading"><div><h3>Create payroll period</h3><p>Pay date must be on or after the period end date.</p></div></div>
        <form className="inline-form period-form" onSubmit={createPeriod}>
          <label>Legal entity
            <select required value={form.legalEntityId} onChange={event => setForm({ ...form, legalEntityId: event.target.value })}>
              <option value="">Select entity</option>
              {entities.map(entity => <option key={entity.id} value={entity.id}>{entity.name} · {entity.currencyCode}</option>)}
            </select>
          </label>
          <label>Period name<input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="Optional" /></label>
          <label>Frequency<select value={form.frequency} onChange={event => setForm({ ...form, frequency: event.target.value as PayrollFrequency })}>
            <option value="monthly">Monthly</option><option value="semi_monthly">Semi-monthly</option><option value="biweekly">Biweekly</option><option value="weekly">Weekly</option><option value="custom">Custom</option>
          </select></label>
          <label>Period start<input required type="date" value={form.startDate} onChange={event => setForm({ ...form, startDate: event.target.value })} /></label>
          <label>Period end<input required type="date" value={form.endDate} onChange={event => setForm({ ...form, endDate: event.target.value })} /></label>
          <label>Pay date<input required type="date" value={form.payDate} onChange={event => setForm({ ...form, payDate: event.target.value })} /></label>
          <button type="submit" className="primary-button" disabled={busy || entities.length === 0}><Plus size={15} />Create draft</button>
        </form>
        {entities.length === 0 && !loading && <p className="form-note">Create a legal entity in Settings before creating a payroll period.</p>}
      </section>

      <section className="content-grid payroll-workspace-grid">
        <div className="panel management-panel">
          <div className="panel-heading">
            <div><h3>Drafts and approvals</h3><p>Select a period to inspect or process it.</p></div>
            <button type="button" className="icon-action" aria-label="Refresh payroll periods" disabled={busy} onClick={() => {
              setLoading(true);
              loadWorkspace().catch(reason => setError(reason instanceof Error ? reason.message : "Could not refresh payroll periods")).finally(() => setLoading(false));
            }}><RotateCw size={15} /></button>
          </div>
          <div className="period-list">
            {periods.map(period => (
              <button type="button" key={period.id} className={`period-list-item${period.id === selectedId ? " selected" : ""}`} onClick={() => setSelectedId(period.id)}>
                <span><strong>{period.name}</strong><small>{period.legalEntityName} · {period.startDate} – {period.endDate}</small></span>
                <span className={`employment-pill ${period.status === "approved" ? "active" : period.status === "rejected" ? "inactive" : ""}`}>{statusLabel(period.status)}</span>
              </button>
            ))}
            {periods.length === 0 && <p className="empty-state">{loading ? "Loading payroll periods…" : "No payroll periods created yet."}</p>}
          </div>
        </div>

        <div className="panel management-panel payroll-detail-panel">
          {!detail ? (
            <div className="empty-workspace"><ClipboardList size={23} /><strong>Select a payroll period</strong><span>Calculated employee snapshots and approval actions appear here.</span></div>
          ) : (
            <>
              <div className="panel-heading">
                <div><h3>{detail.name}</h3><p>{detail.legalEntityName} · {detail.frequency.replace("_", " ")} · Pay date {detail.payDate}</p></div>
                <StatusPill status={statusLabel(detail.status)} />
              </div>
              {detail.status === "draft" && <div className="payroll-toolbar">
                <button type="button" className="secondary-button" disabled={busy} onClick={calculate}><RotateCw size={15} />{detail.items?.length ? "Recalculate draft" : "Calculate payroll"}</button>
                <p>Recalculation replaces draft snapshots only; submitted periods are immutable.</p>
              </div>}
              {detail.status === "approved" && (
                <div className="payroll-toolbar">
                  <button type="button" className="secondary-button" disabled={busy || Boolean(batchId)} onClick={prepareBatch}>
                    Prepare locked batch
                  </button>
                  {batchId && <>
                    <button type="button" className="secondary-button" disabled={busy} onClick={() => controlBatch("lock")}>Lock batch</button>
                    <button type="button" className="secondary-button" disabled={busy} onClick={() => controlBatch("submit")}>Submit batch</button>
                    <button type="button" className="primary-button" disabled={busy} onClick={() => controlBatch("approve")}>Approve batch</button>
                    <button type="button" className="danger-button" disabled={busy || !comment.trim()} onClick={() => controlBatch("reject")}>Reject batch</button>
                    <button type="button" className="secondary-button" disabled={busy} onClick={downloadSandboxFile}>Generate sandbox file</button>
                  </>}
                  <p>Batch approval is independent and live payments are never initiated here.</p>
                </div>
              )}
              {detail.items && detail.items.length > 0 ? (
                <div className="table-wrap">
                  <table>
                    <caption className="sr-only">Payroll calculation snapshots</caption>
                    <thead><tr><th>EMPLOYEE</th><th>GROSS</th><th>DEDUCTIONS</th><th>EMPLOYER COSTS</th><th>NET</th></tr></thead>
                    <tbody>
                      {detail.items.map(item => (
                        <tr key={item.id}>
                          <td>
                            <strong>{item.employeeName}</strong>
                            <details className="component-breakdown"><summary>View {item.components.length} component{item.components.length === 1 ? "" : "s"}</summary>
                              <ul>{item.components.map(component => <li key={component.id}><span>{component.name} · {component.componentType.replace("_", " ")}</span><b>{formatCurrency(component.calculatedAmount, component.currencyCode)}</b>{component.isStatutory && <small>Statutory · verified {component.sourceVerifiedOn ?? "date not recorded"} · reviewer {component.reviewedBy ?? "not recorded"}</small>}</li>)}</ul>
                            </details>
                          </td>
                          <td>{formatCurrency(item.grossEarnings, item.currencyCode)}</td><td>{formatCurrency(item.totalDeductions, item.currencyCode)}</td><td>{formatCurrency(item.employerContributions, item.currencyCode)}</td><td className="amount">{formatCurrency(item.netAmount, item.currencyCode)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="payroll-total"><span>{detail.items.length} employee snapshots · {detail.currencyCode}</span><strong>Net total {formatCurrency(sumMoney(detail.items.map(item => item.netAmount)), detail.currencyCode ?? "USD")}</strong></div>
                </div>
              ) : <p className="empty-state">No calculated snapshots. Calculate this draft to review employee compensation.</p>}

              {(detail.status === "draft" && (detail.items?.length ?? 0) > 0 || detail.status === "pending_approval") && (
                <div className="approval-form">
                  <label>{detail.status === "draft" ? "Submitted by" : "Reviewer name"}<input required value={actorName} onChange={event => setActorName(event.target.value)} placeholder="Enter name" /></label>
                  <label>{detail.status === "pending_approval" ? "Decision comment / rejection reason" : "Submission note"}<input required={detail.status === "pending_approval"} value={comment} onChange={event => setComment(event.target.value)} placeholder={detail.status === "pending_approval" ? "Required when rejecting" : "Optional"} /></label>
                  {detail.status === "draft"
                    ? <button type="button" className="primary-button" disabled={busy} onClick={submit}><Send size={15} />Submit for approval</button>
                    : <div className="welcome-actions">
                      <button type="button" className="primary-button" disabled={busy} onClick={() => decide("approve")}><CheckCircle2 size={15} />Approve</button>
                      <button type="button" className="danger-button" disabled={busy || !comment.trim()} onClick={() => decide("reject")}><XCircle size={15} />Reject</button>
                    </div>}
                  <p className="form-note">Names are reviewer-entered and not authenticated or identity-verified.</p>
                </div>
              )}

              {detail.rejectionReason && <p className="notice-error">Rejection reason: {detail.rejectionReason}</p>}
              {detail.approvals && detail.approvals.length > 0 && <div className="approval-ledger"><strong>Approval history</strong>{detail.approvals.map(approval => <p key={approval.id}><span>{approval.action} · {approval.actorName}</span><small>{approval.comment || "No comment"} · identity not verified</small></p>)}</div>}
            </>
          )}
        </div>
      </section>

      <section className="panel management-panel">
        <div className="panel-heading"><div><h3>Payroll history</h3><p>Finalized records retain the calculated employee snapshots; this is not a payment ledger.</p></div></div>
        <div className="table-wrap">
          <table>
            <caption className="sr-only">Approved and rejected payroll periods</caption>
            <thead><tr><th>PERIOD</th><th>ENTITY</th><th>PAY DATE</th><th>EMPLOYEES</th><th>GROSS</th><th>DEDUCTIONS</th><th>NET</th><th>STATUS</th></tr></thead>
            <tbody>
              {history.map(period => <tr key={period.id}>
                <td><button className="text-button" type="button" onClick={() => setSelectedId(period.id)}>{period.name}</button><small className="table-subtext">{period.startDate} – {period.endDate}</small></td>
                <td>{period.legalEntityName}</td><td>{period.payDate}</td><td>{period.employeeCount}</td>
                <td>{formatCurrency(period.grossTotal ?? 0, period.currencyCode ?? "USD")}</td><td>{formatCurrency(period.deductionsTotal ?? 0, period.currencyCode ?? "USD")}</td>
                <td>{formatCurrency(period.netTotal ?? 0, period.currencyCode ?? "USD")}</td><td><StatusPill status={statusLabel(period.status)} /></td>
              </tr>)}
              {history.length === 0 && <tr><td colSpan={8} className="empty-state">Approved or rejected payroll periods will be listed here.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
