type Props = { label: string; value: string; change: string; positive?: boolean; icon: string };
export default function StatCard({ label, value, change, positive = true, icon }: Props) {
  return <article className="stat-card">
    <div className="stat-top"><span>{label}</span><span className="stat-icon" aria-hidden="true">{icon}</span></div>
    <strong className="stat-value">{value}</strong>
    <p className={`stat-change ${positive ? "up" : "down"}`}><span aria-hidden="true">{positive ? "↗" : "↘"}</span> {change} <span className="muted">vs last month</span></p>
  </article>;
}