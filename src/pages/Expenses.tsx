import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Download, Plus, Pencil, Trash2 } from "lucide-react";
import { useAppDispatch, useAppSelector } from "../app/hooks";
import { api } from "../api";
import { createExpense, decideExpense, deleteExpense, fetchExpenses, updateExpense } from "../features/expenses/expensesSlice";
import { fetchEmployees } from "../features/payroll/payrollSlice";
import { useSearchParams } from "react-router-dom";
import { useReportingPeriod } from "../app/ReportingPeriodContext";
import type { Expense, ExpenseDecision } from "../types";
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

function csvCell(value: string | number | null | undefined) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function downloadFile(filename: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function Expenses() {
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(() => searchParams.get("search") ?? "");
  const [editing, setEditing] = useState<Expense | null>(null);
  const [form, setForm] = useState<Expense>(emptyExpense);
  const [isOpen, setIsOpen] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<{ expense: Expense; decision: ExpenseDecision } | null>(null);
  const [reviewerName, setReviewerName] = useState("");
  const [reviewComment, setReviewComment] = useState("");
  const [decisionSaving, setDecisionSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [filters, setFilters] = useState({
    category: "",
    status: "",
    currencyCode: "",
    legalEntityId: "",
    departmentId: "",
    fromDate: "",
    toDate: ""
  });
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
  const categories = useMemo(() => [...new Set(periodExpenses.map(expense => expense.category))].sort(), [periodExpenses]);
  const currencies = useMemo(() => [...new Set(periodExpenses.map(expense => expense.currencyCode ?? "USD"))].sort(), [periodExpenses]);
  const legalEntities = useMemo(() => [...new Map(periodExpenses
    .filter(expense => expense.legalEntityId)
    .map(expense => [expense.legalEntityId!, expense.legalEntityName ?? expense.legalEntityId!])).entries()], [periodExpenses]);
  const departments = useMemo(() => [...new Map(periodExpenses
    .filter(expense => expense.departmentId)
    .map(expense => [expense.departmentId!, expense.departmentName ?? expense.departmentId!])).entries()], [periodExpenses]);
  const filtered = periodExpenses.filter(expense =>
    `${expense.title} ${expense.category} ${expense.employeeName ?? ""}`.toLowerCase().includes(query.toLowerCase()) &&
    (!filters.category || expense.category === filters.category) &&
    (!filters.status || expense.status === filters.status) &&
    (!filters.currencyCode || (expense.currencyCode ?? "USD") === filters.currencyCode) &&
    (!filters.legalEntityId || expense.legalEntityId === filters.legalEntityId) &&
    (!filters.departmentId || expense.departmentId === filters.departmentId) &&
    (!filters.fromDate || expense.date >= filters.fromDate) &&
    (!filters.toDate || expense.date <= filters.toDate)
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

  async function submitDecision(event: FormEvent) {
    event.preventDefault();
    if (!reviewTarget || !reviewerName.trim() || (reviewTarget.decision === "Rejected" && !reviewComment.trim())) return;
    setDecisionSaving(true);
    const result = await dispatch(decideExpense({
      id: reviewTarget.expense.id,
      decision: reviewTarget.decision,
      reviewerName: reviewerName.trim(),
      comment: reviewComment.trim()
    }));
    setDecisionSaving(false);
    if (decideExpense.fulfilled.match(result)) {
      setReviewTarget(null);
      setReviewerName("");
      setReviewComment("");
    }
  }

  async function removeExpense(expense: Expense) {
    if (window.confirm(`Delete ${expense.title}?`)) await dispatch(deleteExpense(expense.id));
  }

  async function exportReport(format: "csv" | "pdf") {
    setExporting(true);
    setExportError(null);
    try {
      const conversions = [];
      let exportCurrency = (await api.getReportingCurrency()).currencyCode;
      for (let offset = 0; offset < filtered.length; offset += 500) {
        const batch = filtered.slice(offset, offset + 500);
        const result = await api.convertForReporting(batch.map(expense => ({
          id: expense.id,
          amount: expense.amount,
          currencyCode: expense.currencyCode ?? "USD",
          effectiveDate: expense.date
        })));
        conversions.push(...result.items);
        exportCurrency = result.currencyCode;
      }
      const conversionById = new Map(conversions.map(item => [item.id, item]));
      const filename = `expenses-${new Date().toISOString().slice(0, 10)}`;
      if (format === "csv") {
        const rows = [
          ["Date", "Expense ID", "Description", "Category", "Employee", "Legal entity", "Department", "Status",
            "Original amount", "Original currency", "Reporting amount", "Reporting currency", "FX rate", "Rate type", "Rate effective date", "Rate sources"],
          ...filtered.map(expense => {
            const conversion = conversionById.get(expense.id);
            return [
              expense.date, expense.id, expense.title, expense.category, expense.employeeName ?? "",
              expense.legalEntityName ?? "", expense.departmentName ?? "", expense.status,
              expense.amount, expense.currencyCode ?? "USD", conversion?.amount ?? "Rate unavailable",
              exportCurrency, conversion?.rate ?? "",
              conversion?.rateType === "demo" ? "Demo (illustrative)" :
                conversion?.rateType === "verified" ? "User-attested" :
                  conversion?.rateType === "identity" ? "Identity" : "Rate unavailable",
              conversion?.effectiveFrom ?? "",
              conversion?.sources.join("; ") ?? ""
            ];
          })
        ];
        downloadFile(`${filename}.csv`, rows.map(row => row.map(csvCell).join(",")).join("\r\n"), "text/csv;charset=utf-8");
      } else {
        const { jsPDF } = await import("jspdf");
        const pdf = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
        pdf.setFontSize(16);
        pdf.text(`Expense report - ${reportingPeriodLabel(period)}`, 40, 42);
        pdf.setFontSize(9);
        pdf.text(`Original transaction amounts are preserved. Reporting currency: ${exportCurrency}. Missing rates are shown explicitly.`, 40, 60);
        const columns = [40, 95, 170, 285, 380, 480, 610, 745];
        const headers = ["Date", "ID", "Description", "Category", "Original amount", `Reporting (${exportCurrency})`, "FX provenance", "Status"];
        headers.forEach((header, index) => pdf.text(header, columns[index], 86));
        let y = 105;
        filtered.forEach((expense, index) => {
          if (y > 550) {
            pdf.addPage();
            y = 45;
          }
          const conversion = conversionById.get(expense.id);
          const rateLabel = conversion?.rateType === "demo" ? "Demo (illustrative)" :
            conversion?.rateType === "verified" ? "User-attested" :
              conversion?.rateType === "identity" ? "Identity" : "Rate unavailable";
          const values = [
            expense.date,
            expense.id,
            expense.title.slice(0, 21),
            expense.category.slice(0, 16),
            formatCurrency(expense.amount, expense.currencyCode ?? "USD"),
            conversion?.amount == null ? "Rate unavailable" : formatCurrency(conversion.amount, exportCurrency),
            `${rateLabel}${conversion?.effectiveFrom ? ` · ${conversion.effectiveFrom}` : ""}${conversion?.sources[0] ? ` · ${conversion.sources[0]}` : ""}`.slice(0, 22),
            expense.status
          ];
          values.forEach((value, column) => pdf.text(String(value), columns[column], y));
          y += 18;
          if (index % 2 === 1) pdf.setDrawColor(230).line(40, y - 8, 800, y - 8);
        });
        pdf.save(`${filename}.pdf`);
      }
    } catch (reason) {
      setExportError(reason instanceof Error ? reason.message : "Could not export expense report");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="page-content">
      <PageHeader
        eyebrow="SPEND MANAGEMENT"
        title="Expenses"
        description="Review, approve and track team spending."
        actions={<>
          <button className="secondary-button" type="button" disabled={exporting} onClick={() => void exportReport("csv")}><Download size={15} /> Export CSV</button>
          <button className="secondary-button" type="button" disabled={exporting} onClick={() => void exportReport("pdf")}><Download size={15} /> Export PDF</button>
          <button className="primary-button" type="button" onClick={openAdd}><Plus size={16} /> Add expense</button>
        </>}
      />
      {exportError && <p className="notice-error" role="alert">{exportError}</p>}
      <section className="panel">
        <div className="panel-heading">
          <div><h3>All expenses <span className="count-badge">{filtered.length}</span></h3><p>{reportingPeriodLabel(period)} · Filtered expense records</p></div>
          <SearchField label="Search expenses" value={query} onChange={setQuery} placeholder="Search expenses..." />
        </div>
        <div className="expense-filters" aria-label="Expense filters">
          <label>Category<select aria-label="Filter by category" value={filters.category} onChange={event => setFilters({ ...filters, category: event.target.value })}><option value="">All categories</option>{categories.map(category => <option key={category}>{category}</option>)}</select></label>
          <label>Status<select aria-label="Filter by status" value={filters.status} onChange={event => setFilters({ ...filters, status: event.target.value })}><option value="">All statuses</option><option>Pending</option><option>Approved</option><option>Rejected</option></select></label>
          <label>Currency<select aria-label="Filter by currency" value={filters.currencyCode} onChange={event => setFilters({ ...filters, currencyCode: event.target.value })}><option value="">All currencies</option>{currencies.map(currency => <option key={currency}>{currency}</option>)}</select></label>
          <label>Legal entity<select aria-label="Filter by legal entity" value={filters.legalEntityId} onChange={event => setFilters({ ...filters, legalEntityId: event.target.value })}><option value="">All entities</option>{legalEntities.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          <label>Department<select aria-label="Filter by department" value={filters.departmentId} onChange={event => setFilters({ ...filters, departmentId: event.target.value })}><option value="">All departments</option>{departments.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          <label>From<input aria-label="Filter from date" type="date" value={filters.fromDate} onChange={event => setFilters({ ...filters, fromDate: event.target.value })} /></label>
          <label>To<input aria-label="Filter to date" type="date" value={filters.toDate} onChange={event => setFilters({ ...filters, toDate: event.target.value })} /></label>
          <button className="text-button" type="button" onClick={() => setFilters({ category: "", status: "", currencyCode: "", legalEntityId: "", departmentId: "", fromDate: "", toDate: "" })}>Clear filters</button>
        </div>
        <div className="table-wrap">
          <table>
            <caption className="sr-only">Expense claims and approval status</caption>
            <thead><tr><th>DESCRIPTION</th><th>CATEGORY</th><th>EMPLOYEE</th><th>ORGANIZATION</th><th>DATE</th><th>AMOUNT</th><th>STATUS</th><th>ACTION</th></tr></thead>
            <tbody>
              {loading && expenses.length === 0 && <tr><td colSpan={8} className="empty-state">Loading expenses...</td></tr>}
              {error && <tr><td colSpan={8} role="alert" className="empty-state">{error}</td></tr>}
              {filtered.map(item => (
                <tr key={item.id}>
                  <td><strong>{item.title}</strong><small className="block-muted">{item.id}{item.review ? ` · ${item.review.reviewerName}` : ""}</small></td>
                  <td>{item.category}</td>
                  <td>{item.employeeName ?? "-"}</td>
                  <td>{item.legalEntityName ?? "Global"}<small className="block-muted">{item.departmentName ?? "Unassigned"}</small></td>
                  <td>{new Date(`${item.date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</td>
                  <td className="amount">{formatCurrency(item.amount, item.currencyCode ?? "USD")}</td>
                  <td><StatusPill status={item.status} /></td>
                  <td>
                    <div className="row-actions">
                      {item.status === "Pending" && <>
                        <button className="small-action" type="button" onClick={() => setReviewTarget({ expense: item, decision: "Approved" })}>Approve</button>
                        <button className="small-action reject-action" type="button" onClick={() => setReviewTarget({ expense: item, decision: "Rejected" })}>Reject</button>
                        <button className="icon-action" type="button" aria-label={`Edit ${item.title}`} onClick={() => openEdit(item)}><Pencil size={14} /></button>
                        <button className="icon-action danger" type="button" aria-label={`Delete ${item.title}`} onClick={() => void removeExpense(item)}><Trash2 size={14} /></button>
                      </>}
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && !error && filtered.length === 0 && <tr><td colSpan={8} className="empty-state">{query || Object.values(filters).some(Boolean) ? "No expenses match these filters." : "No expense records in this reporting period."}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {isOpen && (
        <Dialog title={editing ? "Edit expense" : "Add expense"} description={editing ? "Update pending expense details." : "Record a new employee expense."} onClose={closeModal}>
          <form className="dialog-form" onSubmit={saveExpense}>
            <div className="form-grid">
              <label>Expense ID<input required readOnly={Boolean(editing)} value={form.id} onChange={event => setForm({ ...form, id: event.target.value.toUpperCase() })} /></label>
              <label>Description<input required value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} /></label>
              <label>Category<input aria-label="Expense category" required value={form.category} onChange={event => setForm({ ...form, category: event.target.value })} /></label>
              <label>Employee<select value={form.employeeId ?? ""} onChange={event => setForm({ ...form, employeeId: event.target.value || null })}><option value="">No employee</option>{employees.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}</select></label>
              <label>Date<input required type="date" value={form.date} onChange={event => setForm({ ...form, date: event.target.value })} /></label>
              <label>Amount<input required type="number" min="0" step="0.0001" value={form.amount} onChange={event => setForm({ ...form, amount: event.target.value })} /></label>
              <label>Currency code<input required maxLength={3} minLength={3} value={form.currencyCode ?? "USD"} onChange={event => setForm({ ...form, currencyCode: event.target.value.toUpperCase() })} /></label>
              <p className="form-help">New expenses are submitted as pending and cannot be self-approved.</p>
            </div>
            {error && <p className="notice-error" role="alert">{error}</p>}
            <div className="modal-actions"><button type="button" className="cancel-button" onClick={closeModal}>Cancel</button><button type="submit" className="primary-button">Save expense</button></div>
          </form>
        </Dialog>
      )}

      {reviewTarget && (
        <Dialog title={`${reviewTarget.decision} expense`} description={`Record the decision for ${reviewTarget.expense.title}.`} onClose={() => setReviewTarget(null)}>
          <form className="dialog-form" onSubmit={submitDecision}>
            <label>Reviewer name<input required value={reviewerName} onChange={event => setReviewerName(event.target.value)} /></label>
            <label>{reviewTarget.decision === "Rejected" ? "Reason (required)" : "Comment (optional)"}<textarea required={reviewTarget.decision === "Rejected"} rows={3} value={reviewComment} onChange={event => setReviewComment(event.target.value)} /></label>
            {error && <p className="notice-error" role="alert">{error}</p>}
            <div className="modal-actions">
              <button type="button" className="cancel-button" onClick={() => setReviewTarget(null)}>Cancel</button>
              <button type="submit" className="primary-button" disabled={decisionSaving}>{decisionSaving ? "Saving..." : `Confirm ${reviewTarget.decision.toLowerCase()}`}</button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
