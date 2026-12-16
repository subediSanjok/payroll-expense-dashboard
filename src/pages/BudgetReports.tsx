import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Download, Plus, Pencil, Trash2 } from "lucide-react";
import Decimal from "decimal.js";
import { api } from "../api";
import PageHeader from "../components/PageHeader";
import Dialog from "../components/Dialog";
import { formatCurrency } from "../reporting";
import type { BudgetAnalysis, BudgetAnalysisItem, LegalEntity } from "../types";

type BudgetForm = {
  category: string;
  legalEntityId: string;
  amount: string;
  currencyCode: string;
};

const emptyForm: BudgetForm = { category: "", legalEntityId: "", amount: "", currencyCode: "USD" };
const statusLabels: Record<BudgetAnalysisItem["status"], string> = {
  on_track: "On track",
  near_limit: "Near limit",
  over_budget: "Over budget",
  rate_required: "Rate required",
  unbudgeted: "Unbudgeted"
};

function rateLabel(rateType: string) {
  if (rateType === "demo") return "Demo (illustrative)";
  if (rateType === "verified") return "User-attested";
  if (rateType === "identity") return "No conversion";
  return rateType;
}

function rateDetails(types: string[], sources: string[]) {
  const labels = types.filter(type => type !== "identity").map(rateLabel);
  if (!labels.length) return types.includes("identity") ? "No conversion required" : "";
  const provenance = [...new Set(labels)].join(", ");
  return sources.length ? `${provenance} · ${sources.join(", ")}` : provenance;
}

function csvCell(value: string | number | null | undefined) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function saveCsv(filename: string, rows: Array<Array<string | number | null>>) {
  const blob = new Blob([rows.map(row => row.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function BudgetReports() {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [entityFilter, setEntityFilter] = useState("");
  const [entities, setEntities] = useState<LegalEntity[]>([]);
  const [analysis, setAnalysis] = useState<BudgetAnalysis | null>(null);
  const [reportingCurrency, setReportingCurrency] = useState("USD");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [editing, setEditing] = useState<{ id: string } | null>(null);
  const [form, setForm] = useState<BudgetForm>(emptyForm);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextAnalysis, nextEntities] = await Promise.all([
        api.getBudgetAnalysis(month, entityFilter || undefined),
        api.getLegalEntities()
      ]);
      setAnalysis(nextAnalysis);
      setReportingCurrency(nextAnalysis.reportingCurrency);
      setEntities(nextEntities);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load budget report");
    } finally {
      setLoading(false);
    }
  }, [entityFilter, month]);

  useEffect(() => { void loadData(); }, [loadData]);

  const budgetItems = useMemo(() => analysis?.items ?? [], [analysis]);
  const budgetCount = budgetItems.filter(item => !item.unbudgeted).length;
  const attentionCount = budgetItems.filter(item => ["near_limit", "over_budget", "rate_required"].includes(item.status)).length;
  const unbudgetedCount = budgetItems.filter(item => item.unbudgeted).length;
  const chartItems = budgetItems.filter(item => !item.unbudgeted);
  const usesDemoRates = budgetItems.some(item => [...item.actualRateTypes, ...item.pendingRateTypes].includes("demo"));
  const usesAttestedRates = budgetItems.some(item => [...item.actualRateTypes, ...item.pendingRateTypes].includes("verified"));

  function openCreate() {
    setEditing(null);
    setForm({ ...emptyForm, currencyCode: reportingCurrency });
    setIsOpen(true);
  }

  function openEdit(item: BudgetAnalysisItem) {
    if (item.unbudgeted || item.amount === null) return;
    setEditing({ id: item.id });
    setForm({
      category: item.category,
      legalEntityId: item.legalEntityId ?? "",
      amount: item.amount,
      currencyCode: item.currencyCode
    });
    setIsOpen(true);
  }

  async function saveBudget(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        periodMonth: month,
        category: form.category.trim(),
        legalEntityId: form.legalEntityId || null,
        amount: form.amount,
        currencyCode: form.currencyCode.toUpperCase()
      };
      if (editing) {
        await api.updateBudget(editing.id, payload);
      } else {
        await api.createBudget({ ...payload, createdBy: "Workspace admin" });
      }
      setIsOpen(false);
      await loadData();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save budget");
    } finally {
      setSaving(false);
    }
  }

  async function removeBudget(item: BudgetAnalysisItem) {
    if (item.unbudgeted || !window.confirm(`Delete the ${item.category} budget for ${month}?`)) return;
    setError(null);
    try {
      await api.deleteBudget(item.id);
      await loadData();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete budget");
    }
  }

  async function exportReport(format: "csv" | "pdf") {
    if (!analysis) return;
    const filename = `budget-report-${month}`;
    if (format === "csv") {
      saveCsv(`${filename}.csv`, [
        ["Month", "Category", "Legal entity", "Budget", "Budget currency", "Approved actual", "Pending", "Remaining", "Utilization %", "Status", "Reporting currency", "Approved FX types", "Approved FX sources", "Pending FX types", "Pending FX sources", "Approved FX issues", "Pending FX issues"],
        ...budgetItems.map(item => [
          month, item.category, item.legalEntityName ?? "Global", item.budgetAmount ?? "",
          item.currencyCode, item.actualAmount ?? "Rate unavailable", item.pendingAmount ?? "Rate unavailable",
          item.remainingAmount ?? "", item.utilizationPercent ?? "", statusLabels[item.status],
          analysis.reportingCurrency, item.actualRateTypes.map(rateLabel).join("; "), item.actualRateSources.join("; "),
          item.pendingRateTypes.map(rateLabel).join("; "), item.pendingRateSources.join("; "),
          item.actualMissingCount, item.pendingMissingCount
        ])
      ]);
      return;
    }

    const { jsPDF } = await import("jspdf");
    const pdf = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
    pdf.setFontSize(16);
    pdf.text(`Budget vs actual - ${month}`, 40, 42);
    pdf.setFontSize(9);
    pdf.text(`Reporting currency: ${analysis.reportingCurrency}. Budgeted lines retain their own currency; unbudgeted amounts use reporting currency.`, 40, 60);
    const positions = [40, 135, 250, 355, 455, 555, 650, 750];
    ["Category", "Entity", "Budget", "Approved", "Pending", "Remaining", "Status", "FX types"].forEach((title, index) => pdf.text(title, positions[index], 86));
    let y = 105;
    for (const item of budgetItems) {
      if (y > 550) {
        pdf.addPage();
        y = 45;
      }
      const currency = item.currencyCode;
      const values = [
        item.category.slice(0, 20),
        (item.legalEntityName ?? (item.unbudgeted ? "Unbudgeted" : "Global")).slice(0, 18),
        item.budgetAmount == null ? "-" : formatCurrency(item.budgetAmount, currency),
        item.actualAmount == null ? "Rate unavailable" : formatCurrency(item.actualAmount, currency),
        item.pendingAmount == null ? "Rate unavailable" : formatCurrency(item.pendingAmount, currency),
        item.remainingAmount == null ? "-" : formatCurrency(item.remainingAmount, currency),
        statusLabels[item.status],
        [...new Set([...item.actualRateTypes, ...item.pendingRateTypes].map(rateLabel))].join(", ").slice(0, 15) || "-"
      ];
      values.forEach((value, index) => pdf.text(String(value), positions[index], y));
      y += 18;
    }
    pdf.save(`${filename}.pdf`);
  }

  function handleExport(format: "csv" | "pdf") {
    void exportReport(format).catch(reason => {
      setError(reason instanceof Error ? reason.message : "Could not export budget report");
    });
  }

  return (
    <div className="page-content">
      <PageHeader
        eyebrow="FINANCIAL PLANNING"
        title="Budgets & reports"
        description="Plan monthly category spend and compare approved actuals with pending claims."
        actions={<>
          <button type="button" className="secondary-button" onClick={() => handleExport("csv")} disabled={!analysis}><Download size={15} /> Export CSV</button>
          <button type="button" className="secondary-button" onClick={() => handleExport("pdf")} disabled={!analysis}><Download size={15} /> Export PDF</button>
          <button type="button" className="primary-button" onClick={openCreate}><Plus size={16} /> Add budget</button>
        </>}
      />

      {error && <p className="notice-error" role="alert">{error}</p>}
      <section className="panel budget-toolbar">
        <label>Reporting month<input aria-label="Reporting month" type="month" value={month} onChange={event => setMonth(event.target.value)} /></label>
        <label>Legal entity<select aria-label="Filter by legal entity" value={entityFilter} onChange={event => setEntityFilter(event.target.value)}><option value="">All entities</option>{entities.map(entity => <option key={entity.id} value={entity.id}>{entity.name}</option>)}</select></label>
        <span className="settings-note">Reporting currency: <strong>{reportingCurrency}</strong></span>
      </section>
      {usesDemoRates
        ? <p className="settings-note">Some actuals use demo exchange rates. These are illustrative only, not for accounting decisions.</p>
        : usesAttestedRates
          ? <p className="settings-note">Some actuals use user-attested rates; source and accuracy have not been independently verified.</p>
          : null}

      <section className="stats-grid budget-stats" aria-label="Monthly budget summary">
        <article className="stat-card"><span>Budget lines</span><strong>{loading ? "..." : budgetCount}</strong><small>Monthly category plans</small></article>
        <article className="stat-card"><span>Needs attention</span><strong>{loading ? "..." : attentionCount}</strong><small>Near limit, over budget, or rate required</small></article>
        <article className="stat-card"><span>Unbudgeted categories</span><strong>{loading ? "..." : unbudgetedCount}</strong><small>Approved or pending spend without a plan</small></article>
      </section>

      <section className="panel budget-chart-panel">
        <div className="panel-heading"><div><h3>Budget utilization</h3><p>Each line is shown in its budget currency to avoid mixing currencies.</p></div></div>
        <div className="budget-chart-list">
          {chartItems.map(item => {
            const ratio = item.utilizationPercent === null ? 0 : new Decimal(item.utilizationPercent).toNumber();
            const width = Math.min(100, Math.max(ratio, item.actualAmount && new Decimal(item.actualAmount).gt(0) ? 2 : 0));
            return (
              <div className="budget-chart-row" key={item.id}>
                <span>{item.category}<small>{item.legalEntityName ?? "Global"} · {item.currencyCode}</small></span>
                <div className="budget-chart-track" role="img" aria-label={`${item.category}: ${item.utilizationPercent ?? "unavailable"} percent of budget used`}>
                  <i className={`budget-chart-fill ${item.status}`} style={{ width: `${width}%` }} />
                </div>
                <strong>{item.utilizationPercent === null ? "Rate unavailable" : `${item.utilizationPercent}%`}</strong>
              </div>
            );
          })}
          {!loading && chartItems.length === 0 && <p className="empty-state">Create a monthly budget to see utilization analysis.</p>}
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div><h3>Budget vs actual <span className="count-badge">{budgetItems.length}</span></h3><p>Approved expenses are actuals; pending claims are displayed separately.</p></div>
        </div>
        <div className="table-wrap">
          <table>
            <caption className="sr-only">Monthly budget versus expense analysis</caption>
            <thead><tr><th>CATEGORY</th><th>LEGAL ENTITY</th><th>BUDGET</th><th>APPROVED ACTUAL</th><th>PENDING</th><th>REMAINING</th><th>STATUS</th><th>ACTION</th></tr></thead>
            <tbody>
              {loading && <tr><td colSpan={8} className="empty-state">Loading budget analysis...</td></tr>}
              {!loading && budgetItems.map(item => {
                const currency = item.currencyCode;
                return (
                  <tr key={item.id}>
                    <td><strong>{item.category}</strong>{item.actualMissingCount > 0 && <small className="block-muted">{item.actualMissingCount} missing rate(s)</small>}</td>
                    <td>{item.legalEntityName ?? (item.unbudgeted ? "No budget" : "Global")}</td>
                    <td className="amount">{item.budgetAmount == null ? "-" : formatCurrency(item.budgetAmount, currency)}</td>
                    <td className="amount">
                      {item.actualAmount == null ? "Rate unavailable" : formatCurrency(item.actualAmount, currency)}
                      {rateDetails(item.actualRateTypes, item.actualRateSources) && <small className="block-muted">{rateDetails(item.actualRateTypes, item.actualRateSources)}</small>}
                    </td>
                    <td className="amount">
                      {item.pendingAmount == null ? "Rate unavailable" : formatCurrency(item.pendingAmount, currency)}
                      {rateDetails(item.pendingRateTypes, item.pendingRateSources) && <small className="block-muted">{rateDetails(item.pendingRateTypes, item.pendingRateSources)}</small>}
                    </td>
                    <td className="amount">{item.remainingAmount == null ? "-" : formatCurrency(item.remainingAmount, currency)}</td>
                    <td><span className={`budget-status ${item.status}`}>{statusLabels[item.status]}</span></td>
                    <td><div className="row-actions">
                      {!item.unbudgeted && <>
                        <button className="icon-action" type="button" aria-label={`Edit ${item.category} budget`} onClick={() => openEdit(item)}><Pencil size={14} /></button>
                        <button className="icon-action danger" type="button" aria-label={`Delete ${item.category} budget`} onClick={() => void removeBudget(item)}><Trash2 size={14} /></button>
                      </>}
                    </div></td>
                  </tr>
                );
              })}
              {!loading && budgetItems.length === 0 && <tr><td colSpan={8} className="empty-state">No budgets or expenses found for {month}.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {isOpen && (
        <Dialog title={editing ? "Edit monthly budget" : "Create monthly budget"} description={`Plan category spending for ${month}.`} onClose={() => setIsOpen(false)}>
          <form className="dialog-form" onSubmit={saveBudget}>
            <div className="form-grid">
              <label>Category<input required list="expense-category-options" maxLength={100} value={form.category} onChange={event => setForm({ ...form, category: event.target.value })} /></label>
              <datalist id="expense-category-options">{budgetItems.map(item => <option key={`${item.id}-category`} value={item.category} />)}</datalist>
              <label>Legal entity<select value={form.legalEntityId} onChange={event => {
                const entity = entities.find(option => option.id === event.target.value);
                setForm({ ...form, legalEntityId: event.target.value, currencyCode: entity?.currencyCode ?? form.currencyCode });
              }}><option value="">Global budget</option>{entities.map(entity => <option key={entity.id} value={entity.id}>{entity.name}</option>)}</select></label>
              <label>Budget amount<input required type="number" min="0" step="0.0001" value={form.amount} onChange={event => setForm({ ...form, amount: event.target.value })} /></label>
              <label>Currency code<input required minLength={3} maxLength={3} value={form.currencyCode} onChange={event => setForm({ ...form, currencyCode: event.target.value.toUpperCase() })} /></label>
            </div>
            {error && <p className="notice-error" role="alert">{error}</p>}
            <div className="modal-actions"><button type="button" className="cancel-button" onClick={() => setIsOpen(false)}>Cancel</button><button type="submit" className="primary-button" disabled={saving}>{saving ? "Saving..." : "Save budget"}</button></div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
