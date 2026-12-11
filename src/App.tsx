import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import Sidebar from "./components/Sidebar";
import Topbar from "./components/Topbar";

const Overview = lazy(() => import("./pages/Overview"));
const Employees = lazy(() => import("./pages/Employees"));
const Expenses = lazy(() => import("./pages/Expenses"));

function Shell() {
  const location = useLocation();
  const title = location.pathname.startsWith("/employees") ? "Employees" : location.pathname.startsWith("/expenses") ? "Expenses" : "Overview";
  return <div className="app-shell"><a className="skip-link" href="#main-content">Skip to main content</a><Sidebar /><main id="main-content" className="main-area"><Topbar title={title} />
    <Suspense fallback={<div className="loading" role="status">Loading page…</div>}><Routes>
      <Route path="/" element={<Overview />} /><Route path="/employees" element={<Employees />} /><Route path="/expenses" element={<Expenses />} /><Route path="*" element={<Navigate to="/" replace />} />
    </Routes></Suspense>
  </main></div>;
}
export default function App() { return <BrowserRouter><Shell /></BrowserRouter>; }