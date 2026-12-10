"use client";

import { useState } from "react";
import { apiAction, usePoll } from "@/lib/usePoll";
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
  if (ep.includes("querydata")) return "Query response";
  return ep;
}

function friendlyState(state) {
  if (!state) return "—";
  return state.replace(/_/g, " ");
}

export default function DeviceTab({ id, kind, initialData = null }) {
  const path = `/api/gateway/api/v1/devices/${id}/${kind}${
    kind === "attendance" || kind === "operation-logs" ? "?limit=200" : ""
  }`;
  const { data, error, loading, reload } = usePoll(path, 15000, initialData);
  const [pullBusy, setPullBusy] = useState(false);
  const [pullMsg, setPullMsg] = useState(null);

  async function pullAttendance() {
    setPullBusy(true);
    setPullMsg(null);
    try {
      await apiAction(`/api/gateway/api/v1/devices/${id}/commands`, {
        body: { command_type: "reset_stamps", payload: { table: "attlog" } },
      });
      await apiAction(`/api/gateway/api/v1/devices/${id}/commands`, {
        body: { command_type: "pull_attendance", payload: {} },
      });
      await apiAction(`/api/gateway/api/v1/devices/${id}/commands`, {
        body: { command_type: "check", payload: {} },
      });
      setPullMsg({ ok: true, text: "Queued attendance pull commands. Records will appear after the device polls." });
      setTimeout(reload, 6000);
    } catch (err) {
      setPullMsg({ ok: false, text: err.message });
    } finally {
      setPullBusy(false);
    }
  }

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

  const rows = data?.heartbeats || data?.attendance || data?.operation_logs || [];

  const title =
    kind === "attendance"
      ? "Check-in History"
      : kind === "operation-logs"
      ? "Device Operation Logs"
      : "Recent Activity";

  return (
    <div className="card">
      <div className="card-head">
        <h2 className="card-title">{title}</h2>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn btn-sm" onClick={reload}>
            Refresh
          </button>
          {kind === "attendance" && (
            <button className="btn btn-sm btn-primary" onClick={pullAttendance} disabled={pullBusy}>
              {pullBusy ? "Queuing…" : "Pull Check-ins"}
            </button>
          )}
        </div>
      </div>
      <div className="card-body tight">
        {pullMsg && (
          <div className={`alert ${pullMsg.ok ? "alert-ok" : "alert-error"}`} style={{ margin: 12 }}>
            {pullMsg.text}
          </div>
        )}

        {!rows.length ? (
          <div className="empty">
            {kind === "attendance"
              ? "No check-ins recorded yet."
              : kind === "operation-logs"
              ? "No device operation logs recorded yet."
              : "No recent device activity."}
          </div>
        ) : (
          <>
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
                      <th>Name</th>
                      <th>State</th>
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
                        <td>
                          <div>{a.member_name || a.device_user_name || "Unlinked"}</div>
                          {a.member_id && (
                            <div className="faint mono" style={{ fontSize: 11 }}>
                              {a.member_code || `${a.member_id.slice(0, 8)}…`}
                            </div>
                          )}
                        </td>
                        <td className="dim">{friendlyState(a.punch_state)}</td>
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

            {kind === "operation-logs" && (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Operation</th>
                      <th>Admin / PIN</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((op) => (
                      <tr key={op.id}>
                        <td className="timeline-time">{fmt(op.occurred_at || op.created_at)}</td>
                        <td>
                          <span className="badge tone-info">
                            {op.op_name ? op.op_name.replace(/_/g, " ") : `op ${op.op_type}`}
                          </span>
                        </td>
                        <td className="mono">
                          {op.operator_name ? `${op.operator_name} (PIN ${op.op_who})` : `PIN ${op.op_who}`}
                        </td>
                        <td className="mono dim">
                          {[op.value1, op.value2, op.value3].join(" / ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
