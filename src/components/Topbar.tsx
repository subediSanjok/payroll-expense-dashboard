import { Bell, Search, ChevronDown } from "lucide-react";
export default function Topbar({ title }: { title: string }) {
  return <header className="topbar"><div><p className="eyebrow">PAYROLL MANAGEMENT</p><h1>{title}</h1></div>
    <div className="top-actions"><label className="search-box"><Search size={17} aria-hidden="true" /><span className="sr-only">Search dashboard</span><input placeholder="Search anything..." /></label>
    <button className="icon-button" aria-label="Notifications"><Bell size={19} /><i /></button><button className="month-button">December 2026 <ChevronDown size={15} /></button></div>
  </header>;
}