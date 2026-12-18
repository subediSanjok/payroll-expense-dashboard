import { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import {
  BookOpen,
  ChevronDown,
  CircleHelp,
  CircleDollarSign,
  LayoutDashboard,
  Banknote,
  ChartNoAxesCombined,
  ReceiptText,
  Settings,
  Users,
  LogOut
} from "lucide-react";
import { useAuth } from "../app/AuthContext";

const accountingLinks = [
  { to: "/accounting/overview", label: "Accounting Overview" },
  { to: "/accounting/tally", label: "Tally Connection" },
  { to: "/accounting/chart-of-accounts", label: "Chart of Accounts" },
  { to: "/accounting/general-ledger", label: "General Ledger" },
  { to: "/accounting/ledger-mapping", label: "Ledger Mapping" },
  { to: "/accounting/cost-centres", label: "Cost Centres" },
  { to: "/accounting/payroll-vouchers", label: "Payroll Vouchers" },
  { to: "/accounting/expense-vouchers", label: "Expense Vouchers" },
  { to: "/accounting/synchronization-queue", label: "Synchronization Queue" },
  { to: "/accounting/reconciliation", label: "Reconciliation" },
  { to: "/accounting/sync-history", label: "Sync History" },
  { to: "/accounting/settings", label: "Accounting Settings" }
];

const primaryLinks = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/employees", label: "Employees", icon: Users },
  { to: "/compensation", label: "Compensation", icon: Banknote },
  { to: "/payroll", label: "Payroll periods", icon: CircleDollarSign },
  { to: "/expenses", label: "Expenses", icon: ReceiptText },
  { to: "/budgets", label: "Budgets & reports", icon: ChartNoAxesCombined }
];

const utilityLinks = [
  { to: "/settings", label: "Settings", icon: Settings },
  { to: "/help", label: "Help center", icon: CircleHelp }
];

export default function Sidebar() {
  const { session, switchWorkspace, signOut } = useAuth();
  const { pathname } = useLocation();
  const role = session?.role ?? "employee";
  const [accountingOpen, setAccountingOpen] = useState(pathname.startsWith("/accounting"));
  const links = role === "employee"
    ? primaryLinks.filter(link => ["/employees", "/expenses"].includes(link.to))
    : role === "approver"
      ? primaryLinks.filter(link => ["/", "/expenses", "/payroll", "/budgets"].includes(link.to))
      : primaryLinks;
  const canOpenSettings = ["owner", "admin", "finance", "auditor"].includes(role);
  const canViewAccounting = ["owner", "admin", "finance", "approver", "auditor"].includes(role);

  useEffect(() => {
    if (pathname.startsWith("/accounting")) setAccountingOpen(true);
  }, [pathname]);

  return (
    <aside className="sidebar">
      <NavLink className="brand" to="/" aria-label="Payday overview">
        <span className="brand-mark" aria-hidden="true"><span /></span>
        <span className="brand-word">payday<span>.</span></span>
      </NavLink>

      <div className="workspace-switcher">
        <span className="workspace-logo" aria-hidden="true">{session?.workspaces.find(item => item.id === session.selectedWorkspaceId)?.name.slice(0, 1).toUpperCase() ?? "W"}</span>
        {session && session.workspaces.length > 1 ? (
          <label className="workspace-select-label">
            <span className="sr-only">Select workspace</span>
            <select
              aria-label="Select workspace"
              value={session.selectedWorkspaceId}
              onChange={event => { void switchWorkspace(event.target.value).catch(() => undefined); }}
            >
              {session.workspaces.map(workspace => (
                <option key={workspace.id} value={workspace.id}>{workspace.name}</option>
              ))}
            </select>
            <small>Workspace</small>
          </label>
        ) : (
          <span><strong>{session?.workspaces.find(item => item.id === session.selectedWorkspaceId)?.name ?? "Workspace"}</strong><small>Workspace</small></span>
        )}
        <span className="workspace-caret" aria-hidden="true">⌄</span>
      </div>

      <nav className="sidebar-nav" aria-label="Workspace navigation">
        <div className="nav-section">
          <p className="nav-caption">WORKSPACE</p>
          <div className="nav-list">
            {links.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
              >
                <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
                <span>{label}</span>
              </NavLink>
            ))}
          </div>
          {canViewAccounting && (
            <div className="accounting-nav-group">
              <button
                type="button"
                className={`nav-link accounting-nav-toggle${pathname.startsWith("/accounting") ? " active" : ""}`}
                aria-expanded={accountingOpen}
                aria-controls="accounting-subnav"
                onClick={() => setAccountingOpen(open => !open)}
              >
                <BookOpen size={18} strokeWidth={1.8} aria-hidden="true" />
                <span>Accounting</span>
                <ChevronDown className={accountingOpen ? "accounting-chevron open" : "accounting-chevron"} size={14} aria-hidden="true" />
              </button>
              {accountingOpen && (
                <div className="accounting-subnav" id="accounting-subnav">
                  {accountingLinks.map(link => (
                    <NavLink
                      key={link.to}
                      to={link.to}
                      className={({ isActive }) => `accounting-subnav-link${isActive ? " active" : ""}`}
                    >
                      {link.label}
                    </NavLink>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="nav-section utility-nav">
          <p className="nav-caption">PREFERENCES</p>
          <div className="nav-list">
            {utilityLinks.filter(link => link.to !== "/settings" || canOpenSettings).map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
              >
                <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
                <span>{label}</span>
              </NavLink>
            ))}
          </div>
        </div>
      </nav>

      <div className="sidebar-bottom">
        <div className="profile">
          <div className="avatar avatar-purple" aria-hidden="true">{session?.user.displayName.split(/\s+/).map(part => part[0]).slice(0, 2).join("").toUpperCase() ?? "U"}</div>
          <div className="profile-copy"><strong>{session?.user.displayName ?? "User"}</strong><small>{role.replace("_", " ")}</small></div>
          <button type="button" className="profile-signout" aria-label="Sign out" onClick={() => { void signOut().catch(() => undefined); }}>
            <LogOut size={15} />
          </button>
        </div>
      </div>
    </aside>
  );
}
