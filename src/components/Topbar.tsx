import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import { Bell, CalendarDays, ChevronDown, Search, X, CircleDollarSign } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAppSelector } from "../app/hooks";
import { useReportingPeriod } from "../app/ReportingPeriodContext";
import type { Employee, Expense } from "../types";

type SearchResult = {
  label: string;
  detail: string;
  to: string;
  kind: "Employee" | "Expense";
};

function getPeriodOptions() {
  const now = new Date();
  return Array.from({ length: 7 }, (_, index) => {
    const month = new Date(now.getFullYear(), now.getMonth() - index, 1);
    return {
      value: `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`,
      label: new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric" }).format(month)
    };
  });
}

function makeSearchResults(query: string, employees: Employee[], expenses: Expense[]): SearchResult[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];

  const employeeResults = employees
    .filter(employee => `${employee.name} ${employee.role} ${employee.department}`.toLowerCase().includes(normalized))
    .slice(0, 3)
    .map(employee => ({
      label: employee.name,
      detail: `${employee.role} · ${employee.department}`,
      to: `/employees?search=${encodeURIComponent(employee.name)}`,
      kind: "Employee" as const
    }));
  const expenseResults = expenses
    .filter(expense => `${expense.title} ${expense.category} ${expense.employeeName ?? ""}`.toLowerCase().includes(normalized))
    .slice(0, 3)
    .map(expense => ({
      label: expense.title,
      detail: `${expense.category} · ${expense.id}`,
      to: `/expenses?search=${encodeURIComponent(expense.title)}`,
      kind: "Expense" as const
    }));

  return [...employeeResults, ...expenseResults].slice(0, 6);
}

export default function Topbar({ title }: { title: string }) {
  const employees = useAppSelector(state => state.payroll.employees);
  const expenses = useAppSelector(state => state.expenses.items);
  const pendingExpenses = expenses.filter(expense => expense.status === "Pending").length;
  const { period, setPeriod } = useReportingPeriod();
  const location = useLocation();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const results = useMemo(() => makeSearchResults(query, employees, expenses), [query, employees, expenses]);
  const options = useMemo(getPeriodOptions, []);

  useEffect(() => {
    setQuery("");
    setSearchOpen(false);
    setMobileSearchOpen(false);
    setNotificationsOpen(false);
  }, [location.pathname]);

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    if (results[0]) {
      navigate(results[0].to);
      setSearchOpen(false);
    }
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") setSearchOpen(false);
    if (event.key === "ArrowDown" && results[0]) {
      event.preventDefault();
      navigate(results[0].to);
      setSearchOpen(false);
    }
  }

  return (
    <header className="topbar">
      <div className="topbar-title">
        <p className="eyebrow">PAYROLL &amp; EXPENSES</p>
        <h1>{title}</h1>
      </div>
      <div className="top-actions">
        <button
          type="button"
          className="mobile-search-button"
          aria-label={mobileSearchOpen ? "Close search" : "Open search"}
          aria-expanded={mobileSearchOpen}
          onClick={() => {
            setMobileSearchOpen(!mobileSearchOpen);
            setSearchOpen(!mobileSearchOpen);
          }}
        >
          {mobileSearchOpen ? <X size={17} /> : <Search size={17} />}
        </button>
        <form className={`global-search${mobileSearchOpen ? " mobile-open" : ""}`} role="search" onSubmit={submitSearch}>
          <Search size={17} aria-hidden="true" />
          <label className="sr-only" htmlFor="global-search-input">Search employees and expenses</label>
          <input
            id="global-search-input"
            type="search"
            value={query}
            autoComplete="off"
            placeholder="Search anything..."
            aria-expanded={searchOpen && query.length > 0}
            aria-controls="global-search-results"
            onFocus={() => setSearchOpen(true)}
            onChange={event => {
              setQuery(event.target.value);
              setSearchOpen(true);
            }}
            onKeyDown={handleSearchKeyDown}
          />
          {query && (
            <button type="button" className="search-clear" aria-label="Clear search" onClick={() => setQuery("")}>
              <X size={14} />
            </button>
          )}
          {searchOpen && query.trim() && (
            <div className="search-results" id="global-search-results">
              {results.length ? results.map((result, index) => (
                <Link
                  className="search-result"
                  key={`${result.kind}-${result.label}-${index}`}
                  to={result.to}
                  onClick={() => setSearchOpen(false)}
                >
                  <span className="search-result-icon" aria-hidden="true">{result.kind === "Employee" ? "P" : "E"}</span>
                  <span className="search-result-copy"><strong>{result.label}</strong><small>{result.detail}</small></span>
                  <span className="search-result-kind">{result.kind}</span>
                </Link>
              )) : <p className="search-empty">No matching records found.</p>}
            </div>
          )}
        </form>

        <div className="topbar-popover-anchor">
          <button
            className={`icon-button notification-button${notificationsOpen ? " is-open" : ""}`}
            type="button"
            aria-label={`Notifications, ${pendingExpenses} pending expense items`}
            aria-expanded={notificationsOpen}
            onClick={() => {
              setNotificationsOpen(!notificationsOpen);
              setSearchOpen(false);
            }}
          >
            <Bell size={18} strokeWidth={1.8} />
            {pendingExpenses > 0 && <span className="notification-dot" />}
          </button>
          {notificationsOpen && (
            <div className="notification-popover">
              <div className="popover-heading"><strong>Needs your attention</strong><span>{pendingExpenses}</span></div>
              <Link to="/payroll" onClick={() => setNotificationsOpen(false)}>
                <span className="notification-icon"><CircleDollarSign size={16} /></span>
                <span><strong>Payroll periods</strong><small>Review calculations and approval history</small></span>
              </Link>
              {pendingExpenses > 0 ? (
                <Link to="/expenses" onClick={() => setNotificationsOpen(false)}>
                  <span className="notification-icon">↗</span>
                  <span><strong>{pendingExpenses} expense{pendingExpenses === 1 ? "" : "s"} to review</strong><small>Pending approval from your team</small></span>
                </Link>
              ) : null}
              {pendingExpenses === 0 && <p className="notifications-clear">No expense claims are waiting for review.</p>}
            </div>
          )}
        </div>

        <label className="period-picker">
          <CalendarDays size={16} aria-hidden="true" />
          <span className="sr-only">Reporting period</span>
          <select aria-label="Reporting period" value={period} onChange={event => setPeriod(event.target.value as typeof period)}>
            <option value="all">All time</option>
            {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
      </div>
    </header>
  );
}
