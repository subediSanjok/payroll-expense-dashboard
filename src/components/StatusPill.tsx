export default function StatusPill({ status }: { status: string }) {
  return <span className={`status status-${status.toLowerCase()}`}><span aria-hidden="true" />{status}</span>;
}