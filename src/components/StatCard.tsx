import type { ReactNode } from "react";

type Props = { label: string; value: string; detail: string; icon: ReactNode };
export default function StatCard({ label, value, detail, icon }: Props) {
  return <article className="stat-card">
    <div className="stat-top"><span>{label}</span><span className="stat-icon" aria-hidden="true">{icon}</span></div>
    <strong className="stat-value">{value}</strong>
    <p className="stat-detail">{detail}</p>
  </article>;
}