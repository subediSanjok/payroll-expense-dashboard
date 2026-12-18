import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import Sidebar from "./components/Sidebar";
import Topbar from "./components/Topbar";
import { ReportingPeriodProvider } from "./app/ReportingPeriodContext";
import { useAppDispatch } from "./app/hooks";
import { fetchEmployees } from "./features/payroll/payrollSlice";
import { fetchExpenses } from "./features/expenses/expensesSlice";
import { AuthProvider, useAuth } from "./app/AuthContext";
import AuthScreen from "./pages/AuthScreen";

const Overview = lazy(() => import("./pages/Overview"));
const Employees = lazy(() => import("./pages/Employees"));
const Compensation = lazy(() => import("./pages/Compensation"));
const Payroll = lazy(() => import("./pages/Payroll"));
const Expenses = lazy(() => import("./pages/Expenses"));
const BudgetReports = lazy(() => import("./pages/BudgetReports"));
const Settings = lazy(() => import("./pages/Settings"));
const Help = lazy(() => import("./pages/Help"));
const Accounting = lazy(() => import("./pages/Accounting"));

function Shell() {
  const location = useLocation();
  const dispatch = useAppDispatch();
  const { session, loading, error: authError } = useAuth();
  const titles: Record<string, string> = {
    "/": "Overview",
    "/employees": "Employees",
    "/compensation": "Compensation",
    "/payroll": "Payroll periods",
    "/expenses": "Expenses",
    "/budgets": "Budgets & reports",
    "/settings": "Settings",
    "/help": "Help center",
    "/accounting/overview": "Accounting Overview",
    "/accounting/tally": "Tally Connection",
    "/accounting/chart-of-accounts": "Chart of Accounts",
    "/accounting/general-ledger": "General Ledger",
    "/accounting/ledger-mapping": "Ledger Mapping",
    "/accounting/cost-centres": "Cost Centres",
    "/accounting/payroll-vouchers": "Payroll Vouchers",
    "/accounting/expense-vouchers": "Expense Vouchers",
    "/accounting/synchronization-queue": "Synchronization Queue",
    "/accounting/reconciliation": "Reconciliation",
    "/accounting/sync-history": "Sync History",
    "/accounting/settings": "Accounting Settings"
  };
  const title = titles[location.pathname] ?? (location.pathname.startsWith("/accounting/") ? "Accounting" : "Overview");

  useEffect(() => {
    if (location.pathname === "/settings" || location.pathname === "/help") {
      dispatch(fetchEmployees());
      dispatch(fetchExpenses());
    }
  }, [dispatch, location.pathname]);

  useEffect(() => {
    document.title = `${title} · Payday`;
  }, [title]);

  if (loading) {
    return <div className="loading auth-loading" role="status">Checking your secure session…</div>;
  }
  if (!session) return <AuthScreen />;
  if (session.role === "employee" && location.pathname === "/") {
    return <Navigate to="/expenses" replace />;
  }

  const canView = session.role === "employee"
    ? ["/expenses", "/employees", "/help"].includes(location.pathname)
    : session.role === "approver"
      ? ["/", "/expenses", "/payroll", "/budgets", "/help"].includes(location.pathname) ||
        location.pathname.startsWith("/accounting/")
      : true;

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <Sidebar />
      <main id="main-content" className="main-area">
        <Topbar title={title} />
        {authError && <p className="notice-error auth-global-error" role="alert">{authError}</p>}
        <Suspense fallback={<div className="loading" role="status">Loading your workspace…</div>}>
          {canView ? <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/employees" element={<Employees />} />
            <Route path="/compensation" element={<Compensation />} />
            <Route path="/payroll" element={<Payroll />} />
            <Route path="/expenses" element={<Expenses />} />
            <Route path="/budgets" element={<BudgetReports />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/help" element={<Help />} />
            <Route path="/accounting/*" element={<Accounting />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes> : <section className="page-content"><p className="notice-error" role="alert">Your workspace role does not grant access to this page.</p></section>}
        </Suspense>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuthProvider>
        <ReportingPeriodProvider>
          <Shell />
        </ReportingPeriodProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}