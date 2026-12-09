"use client";

import { usePoll } from "@/lib/usePoll";
import StatusBadge from "@/components/StatusBadge";

function fmt(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function friendlyEndpoint(ep) {
  if (!ep) return "Ping";
  if (ep.includes("cdata")) return "Check-in / Sync";
  if (ep.includes("getrequest")) return "Command check";
  if (ep.includes("devicecmd")) return "Command result";
  return ep;
}

export default function DeviceTab({ id, kind, initialData = null }) {
  const path = `/api/gateway/api/v1/devices/${id}/${kind}${
    kind === "attendance" ? "?limit=200" : ""
  }`;
  const { data, error, loading, reload } = usePoll(path, 15000, initialData);

  if (loading && !data) {
    return (
      <div className="card">
        <div className="loading">
          <span className="spinner" /> Loading…
        </div>
      </div>
    );
  }
  if (error) return <div className="alert alert-error">{error}</div>;

  const rows = data?.heartbeats || data?.attendance || [];

  if (!rows.length) {
    return (
      <div className="card">
        <div className="empty">
          {kind === "attendance" ? "No check-ins recorded yet." : "No recent device activity."}
        </div>
      </div>
    );
  }

  return (
    <div className="card">
      <div className="card-head">
        <h2 className="card-title">
          {kind === "attendance" ? "Check-in History" : "Recent Activity"}
        </h2>
        <button className="btn btn-sm" onClick={reload}>
          Refresh
        </button>
      </div>
      <div className="card-body tight">
        {kind === "heartbeats" && (
          <div className="timeline">
            {rows.map((h, i) => (
              <div className="timeline-item" key={i}>
                <span className="timeline-time">{fmt(h.received_at)}</span>
                <span className="timeline-main">
                  <span>{friendlyEndpoint(h.endpoint)}</span>
                  {h.source_ip && (
                    <span className="faint mono" style={{ marginLeft: 10 }}>
                      {h.source_ip}
                    </span>
                  )}
                </span>
                <span className="timeline-side">
                  {h.response_time_ms != null && (
                    <span className="mono dim">{h.response_time_ms}ms</span>
                  )}
                  <StatusBadge status={h.status} />
                </span>
              </div>
            ))}
          </div>
        )}

        {kind === "attendance" && (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>PIN</th>
                  <th>Member</th>
                  <th>Method</th>
                  <th>Match</th>
                  <th>Sync</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td className="timeline-time">{fmt(a.punched_at)}</td>
                    <td className="mono">{a.device_user_id || "—"}</td>
                    <td className="mono dim">
                      {a.member_id ? `${a.member_id.slice(0, 8)}…` : "Unlinked"}
                    </td>
                    <td className="dim">{a.verify_method || "—"}</td>
                    <td>
                      <StatusBadge status={a.match_status} />
                    </td>
                    <td>
                      <StatusBadge status={a.delivery_status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
