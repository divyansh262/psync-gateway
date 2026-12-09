import Link from "next/link";
import { api } from "@/lib/api";
import StatusBadge from "@/components/StatusBadge";

export const dynamic = "force-dynamic";

function fmt(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function AlertsPage({ searchParams }) {
  const sp = await searchParams;
  const status = sp.status ?? "open";

  let alerts = [];
  let error = null;
  try {
    ({ alerts } = await api.alerts({ status }));
  } catch (err) {
    error = err.message;
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Alerts</h1>
          <p className="page-sub">Offline devices and connection issues</p>
        </div>
        <div className="page-actions">
          <div className="segmented">
            <Link href="/alerts?status=open" className={`segmented-btn${status === "open" ? " active" : ""}`}>
              Open
            </Link>
            <Link href="/alerts?status=resolved" className={`segmented-btn${status === "resolved" ? " active" : ""}`}>
              Resolved
            </Link>
            <Link href="/alerts?status=" className={`segmented-btn${!status ? " active" : ""}`}>
              All
            </Link>
          </div>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="card">
        <div className="card-body tight">
          {alerts.length === 0 && !error ? (
            <div className="empty">No {status || ""} alerts. Everything looks good.</div>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Severity</th>
                    <th>Details</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {alerts.map((a) => (
                    <tr key={a.id}>
                      <td className="timeline-time">{fmt(a.created_at)}</td>
                      <td>
                        <StatusBadge status={a.severity} />
                      </td>
                      <td>{a.message}</td>
                      <td>
                        <StatusBadge status={a.status} />
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {a.device_id ? (
                          <Link href={`/devices/${a.device_id}`} className="btn btn-sm">
                            Open device →
                          </Link>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
