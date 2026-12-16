import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import Sidebar from "./components/Sidebar";
import Topbar from "./components/Topbar";
import { ReportingPeriodProvider } from "./app/ReportingPeriodContext";
import { useAppDispatch } from "./app/hooks";
import { fetchEmployees } from "./features/payroll/payrollSlice";
import { fetchExpenses } from "./features/expenses/expensesSlice";

const Overview = lazy(() => import("./pages/Overview"));
const Employees = lazy(() => import("./pages/Employees"));
const Compensation = lazy(() => import("./pages/Compensation"));
const Payroll = lazy(() => import("./pages/Payroll"));
const Expenses = lazy(() => import("./pages/Expenses"));
const BudgetReports = lazy(() => import("./pages/BudgetReports"));
const Settings = lazy(() => import("./pages/Settings"));
const Help = lazy(() => import("./pages/Help"));

function Shell() {
  const location = useLocation();
  const dispatch = useAppDispatch();
  const titles: Record<string, string> = {
    "/": "Overview",
    "/employees": "Employees",
    "/compensation": "Compensation",
    "/payroll": "Payroll periods",
    "/expenses": "Expenses",
    "/budgets": "Budgets & reports",
    "/settings": "Settings",
    "/help": "Help center"
  };
  const title = titles[location.pathname] ?? "Overview";

  useEffect(() => {
    if (location.pathname === "/settings" || location.pathname === "/help") {
      dispatch(fetchEmployees());
      dispatch(fetchExpenses());
    }
  }, [dispatch, location.pathname]);

  useEffect(() => {
    document.title = `${title} · Payday`;
  }, [title]);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <Sidebar />
      <main id="main-content" className="main-area">
        <Topbar title={title} />
        <Suspense fallback={<div className="loading" role="status">Loading your workspace…</div>}>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/employees" element={<Employees />} />
            <Route path="/compensation" element={<Compensation />} />
            <Route path="/payroll" element={<Payroll />} />
            <Route path="/expenses" element={<Expenses />} />
            <Route path="/budgets" element={<BudgetReports />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/help" element={<Help />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ReportingPeriodProvider>
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Shell />
      </BrowserRouter>
    </ReportingPeriodProvider>
  );
}