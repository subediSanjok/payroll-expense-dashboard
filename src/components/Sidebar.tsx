import { NavLink } from "react-router-dom";
import { LayoutDashboard, Users, Receipt, Wallet, Settings, CircleHelp } from "lucide-react";

const links = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/employees", label: "Employees", icon: Users },
  { to: "/expenses", label: "Expenses", icon: Receipt }
];
export default function Sidebar() {
  return <aside className="sidebar" aria-label="Main navigation">
    <a className="brand" href="/" aria-label="Payday home"><span className="brand-mark">p</span><span>payday</span></a>
    <p className="nav-caption">WORKSPACE</p>
    <nav className="nav-list">
      {links.map(({ to, label, icon: Icon, end }) => <NavLink key={to} to={to} end={end} className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}>
        <Icon size={18} aria-hidden="true" /><span>{label}</span>
      </NavLink>)}
    </nav>
    <div className="sidebar-bottom">
      <a className="nav-link" href="mailto:support@example.com"><CircleHelp size={18} />Help center</a>
      <a className="nav-link" href="#settings"><Settings size={18} />Settings</a>
      <div className="profile"><div className="avatar avatar-purple">JD</div><div><strong>Jordan Davis</strong><small>Admin account</small></div><span className="profile-dots" aria-hidden="true">···</span></div>
    </div>
  </aside>;
}