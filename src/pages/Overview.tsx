import { useEffect, useState } from "react";
import Decimal from "decimal.js";
import { AlertTriangle, ArrowRight, ArrowUpRight, Clock3, Download, ReceiptText, UsersRound, Wallet } from "lucide-react";
import { Link } from "react-router-dom";
import { useAppDispatch, useAppSelector } from "../app/hooks";
import { api } from "../api";
import { useReportingPeriod } from "../app/ReportingPeriodContext";
import { fetchEmployees } from "../features/payroll/payrollSlice";
import { fetchExpenses } from "../features/expenses/expensesSlice";
import StatCard from "../components/StatCard";
import PageHeader from "../components/PageHeader";
import { buildOverviewCsv } from "../reports";
import { formatCurrency, isInReportingPeriod, reportingPeriodLabel, sumMoney } from "../reporting";
import { useAuth } from "../app/AuthContext";
import { buildFinancialIntelligence, type FinancialIntelligence } from "../financial-intelligence";
import type { ReportingConversion } from "../types";

const chartColors = ["#7466e8", "#32b8a6", "#f0a35e", "#6a9fe8", "#db76a8"];

export default function Overview() {
  const dispatch = useAppDispatch();
  const employees = useAppSelector(state => state.payroll.employees);
  const expenses = useAppSelector(state => state.expenses.items);
  const { period } = useReportingPeriod();
  const { session } = useAuth();
  const [reportingCurrency, setReportingCurrency] = useState("USD");
  const [conversions, setConversions] = useState<Record<string, ReportingConversion>>({});
  const [conversionLoading, setConversionLoading] = useState(true);
  const [conversionError, setConversionError] = useState<string | null>(null);
  const [payrollPeriods, setPayrollPeriods] = useState<Awaited<ReturnType<typeof api.getPayrollPeriods>>>([]);
  const [budgetAnalysis, setBudgetAnalysis] = useState<Awaited<ReturnType<typeof api.getBudgetAnalysis>> | null>(null);
  const [intelligenceError, setIntelligenceError] = useState<string | null>(null);
  const [intelligenceLoading, setIntelligenceLoading] = useState(true);

  useEffect(() => {
    dispatch(fetchEmployees());
    dispatch(fetchExpenses());
  }, [dispatch]);

  useEffect(() => {
    let active = true;
    const month = period === "all" ? new Date().toISOString().slice(0, 7) : period;
    setIntelligenceLoading(true);
    setIntelligenceError(null);
    const isEmployee = session?.role === "employee";
    Promise.all([
      isEmployee ? Promise.resolve([]) : api.getPayrollPeriods(),
      isEmployee ? Promise.resolve(null) : api.getBudgetAnalysis(month)
    ]).then(([periods, analysis]) => {
      if (!active) return;
      setPayrollPeriods(periods);
      setBudgetAnalysis(analysis);
    }).catch(reason => {
      if (!active) return;
      setIntelligenceError(reason instanceof Error ? reason.message : "Could not load financial intelligence");
      setPayrollPeriods([]);
      setBudgetAnalysis(null);
    }).finally(() => {
      if (active) setIntelligenceLoading(false);
    });
    return () => { active = false; };
  }, [period, session?.role, session?.selectedWorkspaceId]);

  useEffect(() => {
    let active = true;
    setConversionLoading(true);
    setConversionError(null);
    api.convertForReporting([
      ...employees.map(employee => ({
        id: `salary:${employee.id}`,
        amount: employee.salary,
        currencyCode: employee.salaryCurrency ?? "USD",
        effectiveDate: new Date().toISOString().slice(0, 10)
      })),
      ...expenses.map(expense => ({
        id: expense.id,
        amount: expense.amount,
        currencyCode: expense.currencyCode ?? "USD",
        effectiveDate: expense.date
      }))
    ]).then(result => {
      if (active) {
        setReportingCurrency(result.currencyCode);
        setConversions(Object.fromEntries(result.items.map(item => [item.id, item])));
      }
    }).catch(reason => {
      if (active) {
        setConversions({});
        setConversionError(reason instanceof Error ? reason.message : "Could not load reporting currency conversions");
      }
    }).finally(() => {
      if (active) setConversionLoading(false);
    });
    return () => { active = false; };
  }, [employees, expenses]);

  const periodExpenses = expenses.filter(expense => isInReportingPeriod(expense.date, period));
  const payrollConversions = employees.map(employee => conversions[`salary:${employee.id}`]);
  const expenseConversions = periodExpenses.map(expense => conversions[expense.id]);
  const payrollRatesReady = !conversionLoading && payrollConversions.every(item => item?.amount !== null && item?.amount !== undefined);
  const expenseRatesReady = !conversionLoading && expenseConversions.every(item => item?.amount !== null && item?.amount !== undefined);
  const payrollTotal = payrollRatesReady ? sumMoney(payrollConversions.map(item => item.amount!)) : null;
  const expenseTotal = expenseRatesReady ? sumMoney(expenseConversions.map(item => item.amount!)) : null;
  const payrollValue = conversionLoading ? "Loading…" : payrollRatesReady
    ? formatCurrency(payrollTotal ?? "0", reportingCurrency)
    : "Rate unavailable";
  const activeEmployees = employees.filter(employee => (employee.employmentStatus ?? "active") === "active").length;
  const categoryEntries = new Map<string, string[]>();
  if (expenseRatesReady) {
    periodExpenses.forEach((expense, index) => {
      const amounts = categoryEntries.get(expense.category) ?? [];
      amounts.push(expenseConversions[index].amount!);
      categoryEntries.set(expense.category, amounts);
    });
  }
  const orderedCategories = [...categoryEntries.entries()]
    .map(([category, amounts]) => [category, sumMoney(amounts)] as [string, string])
    .sort((a, b) => new Decimal(b[1]).comparedTo(a[1]));
  const chartCategories = orderedCategories.length > 4
    ? [...orderedCategories.slice(0, 3), ["Other", sumMoney(orderedCategories.slice(3).map(([, amount]) => amount))] as [string, string]]
    : orderedCategories;
  const visibleConversions = [...payrollConversions, ...expenseConversions]
    .filter((item): item is ReportingConversion => item !== undefined);
  const usesDemoRates = visibleConversions.some(item => item.rateType === "demo");
  const usesAttestedRates = visibleConversions.some(item => item.rateType === "verified");
  const reportPercentage = (amount: string) => expenseTotal && new Decimal(expenseTotal).gt(0)
    ? new Decimal(amount).div(expenseTotal).mul(100).toDecimalPlaces(0).toNumber()
    : 0;
  const reportWidth = (amount: string) => expenseTotal && new Decimal(expenseTotal).gt(0)
    ? new Decimal(amount).div(expenseTotal).mul(100).toNumber()
    : 0;
  const intelligenceMonth = period === "all" ? new Date().toISOString().slice(0, 7) : period;
  const intelligence: FinancialIntelligence = buildFinancialIntelligence(
    expenses, budgetAnalysis, payrollPeriods, intelligenceMonth
  );

  function exportReport() {
    const blob = new Blob([buildOverviewCsv(employees, periodExpenses)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `payday-overview-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="page-content">
      <PageHeader
        eyebrow="YOUR WORKSPACE"
        title="Welcome back, Jordan"
        description={`Here’s your team's financial snapshot for ${reportingPeriodLabel(period).toLowerCase()}.`}
        actions={
          <button className="primary-button" type="button" onClick={exportReport}>
            <Download size={16} aria-hidden="true" /> Export report
          </button>
        }
      />

      <section className="stats-grid" aria-label="Payroll and expense summary">
        <StatCard label="Monthly base payroll" value={payrollValue} detail={`Reporting currency · ${reportingCurrency}`} icon={<Wallet size={19} />} />
        <StatCard label="Team members" value={String(employees.length).padStart(2, "0")} detail="Employee records" icon={<UsersRound size={19} />} />
        <StatCard label="Active employees" value={String(activeEmployees).padStart(2, "0")} detail="Employment records" icon={<Clock3 size={19} />} />
        <StatCard label="Expenses" value={expenseTotal === null ? conversionLoading ? "Loading…" : "Rate unavailable" : formatCurrency(expenseTotal, reportingCurrency)} detail={`${reportingPeriodLabel(period)} · ${reportingCurrency}`} icon={<ReceiptText size={19} />} />
      </section>
      {conversionError
        ? <p className="notice-error" role="alert">{conversionError}</p>
        : usesDemoRates
          ? <p className="settings-note">Reporting values include demo exchange rates and are illustrative only, not for accounting or payroll decisions.</p>
          : usesAttestedRates
            ? <p className="settings-note">Exchange rates marked verified are user-attested; their source and accuracy are not independently verified by this app.</p>
            : null}
      {!conversionLoading && (payrollRatesReady === false || expenseRatesReady === false) && !conversionError &&
        <p className="notice-error" role="status">A dated exchange rate is missing for at least one amount. Converted totals are withheld rather than mixing currencies.</p>}

      <section className="panel intelligence-panel" aria-labelledby="intelligence-heading">
        <div className="panel-heading">
          <div><h3 id="intelligence-heading">Financial intelligence</h3><p>Rule-based review signals from workspace activity · {intelligenceMonth}</p></div>
          <Link to="/budgets" className="text-link">Review reports <ArrowUpRight size={15} /></Link>
        </div>
        {intelligenceError
          ? <p className="notice-error" role="alert">{intelligenceError}</p>
          : <div className="intelligence-content">
            <div className="intelligence-metrics" aria-label="Financial review indicators">
              <div><strong>{intelligenceLoading ? "…" : intelligence.budgetRisks}</strong><span>Budget signals</span></div>
              <div><strong>{intelligenceLoading ? "…" : intelligence.pendingApprovals}</strong><span>Awaiting approval</span></div>
              <div><strong>{intelligenceLoading ? "…" : intelligence.duplicateGroups}</strong><span>Possible duplicates</span></div>
              <div><strong>{intelligenceLoading ? "…" : intelligence.unusualExpenses}</strong><span>Unusual expenses</span></div>
            </div>
            {!intelligenceLoading && <div className="intelligence-alerts" aria-live="polite">
              {intelligence.insights.length
                ? intelligence.insights.map(insight => (
                  <Link className={`intelligence-alert ${insight.severity}`} to={insight.href} key={insight.id}>
                    <AlertTriangle size={15} aria-hidden="true" />
                    <span><strong>{insight.title}</strong><small>{insight.description}</small></span>
                    <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                ))
                : <p className="intelligence-empty">No budget risks, duplicate claims, or unusual approved expenses were detected for this period.</p>}
            </div>}
            {period === "all" && <p className="intelligence-footnote">For “all recorded time,” budget and approval signals use the current month; duplicate and unusual-expense checks use available history.</p>}
          </div>}
      </section>

      <div className="content-grid">
        <section className="panel data-panel">
          <div className="panel-heading">
            <div><h3>Payroll overview</h3><p>Monthly base salary and employment status by team member</p></div>
            <Link to="/employees" className="text-link">View employees <ArrowUpRight size={15} /></Link>
          </div>
          <div className="table-wrap">
            <table>
              <caption className="sr-only">Employee salary records</caption>
              <thead><tr><th>EMPLOYEE</th><th>DEPARTMENT</th><th>MONTHLY BASE</th><th>EMPLOYMENT</th></tr></thead>
              <tbody>
                {employees.slice(0, 5).map(person => (
                  <tr key={person.id}>
                    <td><div className="person-cell"><div className="avatar">{person.initials}</div><div><strong>{person.name}</strong><small>{person.role}</small></div></div></td>
                    <td>{person.department}</td>
                    <td className="amount">{formatCurrency(person.salary, person.salaryCurrency ?? "USD")}</td>
                    <td><span className={`employment-pill ${(person.employmentStatus ?? "active") === "active" ? "active" : "inactive"}`}>{(person.employmentStatus ?? "active") === "active" ? "Active" : "Inactive"}</span></td>
                  </tr>
                ))}
                {employees.length === 0 && <tr><td colSpan={4} className="empty-state">No employee records yet.</td></tr>}
              </tbody>
            </table>
          </div>
          <Link to="/employees" className="panel-footer">Manage employees <ArrowRight size={15} /></Link>
        </section>

        <section className="panel expense-panel">
          <div className="panel-heading">
            <div><h3>Expense breakdown</h3><p>{reportingPeriodLabel(period)}</p></div>
            <Link to="/expenses" className="text-link">View all <ArrowUpRight size={15} /></Link>
          </div>
          <div className="expense-total"><strong>{expenseTotal === null ? "Rate unavailable" : formatCurrency(expenseTotal, reportingCurrency)}</strong><span>total expenses · {reportingCurrency}</span></div>
          <div
            className="bar-track"
            role="img"
            aria-label={`Expense categories: ${chartCategories.map(([name, amount]) => `${name} ${reportPercentage(amount)} percent`).join(", ") || (expenseRatesReady ? "no recorded expenses" : "exchange rates unavailable")}`}
          >
            {chartCategories.map(([name, amount], index) => (
              <span
                key={name}
                title={`${name}: ${formatCurrency(amount, reportingCurrency)}`}
                style={{ width: `${reportWidth(amount)}%`, backgroundColor: chartColors[index % chartColors.length] }}
              />
            ))}
          </div>
          <div className="legend">
            {chartCategories.length
              ? chartCategories.map(([name, amount], index) => (
                <span key={name}><i className="dot" style={{ backgroundColor: chartColors[index % chartColors.length] }} />{name}<b>{reportPercentage(amount)}%</b></span>
              ))
              : <p className="legend-empty">{expenseRatesReady ? "No expenses in this reporting period." : "Expense breakdown unavailable until applicable rates are configured."}</p>}
          </div>
          <div className="expense-activity">
            <h4>Recent expenses</h4>
            {periodExpenses.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3).map(item => (
              <div className="activity-row" key={item.id}>
                <div className="activity-icon" aria-hidden="true"><ReceiptText size={14} /></div>
                <div><strong>{item.title}</strong><small>{item.category}</small></div>
                <b>{formatCurrency(item.amount, item.currencyCode ?? "USD")}</b>
              </div>
            ))}
            {periodExpenses.length === 0 && <p className="activity-empty">There are no expenses for this period.</p>}
          </div>
          <Link to="/expenses" className="panel-footer">Review expenses <ArrowRight size={15} /></Link>
        </section>
      </div>

      <div className="tip-banner">
        <div className="tip-icon"><Clock3 size={17} /></div>
        <div>
          <strong>Payroll periods and approvals</strong>
          <p>Create a period, inspect calculation snapshots, and track approval decisions.</p>
        </div>
        <Link to="/payroll">Open payroll workspace <ArrowRight size={15} /></Link>
      </div>
    </div>
  );
}
