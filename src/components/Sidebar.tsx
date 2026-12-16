import { NavLink } from "react-router-dom";
import {
  CircleHelp,
  CircleDollarSign,
  LayoutDashboard,
  Banknote,
  ChartNoAxesCombined,
  ReceiptText,
  Settings,
  Users
} from "lucide-react";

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
  return (
    <aside className="sidebar">
      <NavLink className="brand" to="/" aria-label="Payday overview">
        <span className="brand-mark" aria-hidden="true"><span /></span>
        <span className="brand-word">payday<span>.</span></span>
      </NavLink>

      <div className="workspace-switcher">
        <span className="workspace-logo" aria-hidden="true">N</span>
        <span><strong>Northstar Studio</strong><small>Workspace</small></span>
        <span className="workspace-caret" aria-hidden="true">⌄</span>
      </div>

      <nav className="sidebar-nav" aria-label="Workspace navigation">
        <div className="nav-section">
          <p className="nav-caption">WORKSPACE</p>
          <div className="nav-list">
            {primaryLinks.map(({ to, label, icon: Icon, end }) => (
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
        </div>
        <div className="nav-section utility-nav">
          <p className="nav-caption">PREFERENCES</p>
          <div className="nav-list">
            {utilityLinks.map(({ to, label, icon: Icon }) => (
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
          <div className="avatar avatar-purple" aria-hidden="true">JD</div>
          <div className="profile-copy"><strong>Jordan Davis</strong><small>Workspace admin</small></div>
          <span className="profile-dots" aria-hidden="true">···</span>
        </div>
      </div>
    </aside>
  );
}
