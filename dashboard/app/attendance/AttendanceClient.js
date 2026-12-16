"use client";

import { useState } from "react";
import Link from "next/link";
import { usePoll } from "@/lib/usePoll";
import { displayAttendanceName, formatDateTime } from "@/lib/format";
import StatusBadge from "@/components/StatusBadge";

function friendlyState(state) {
  if (!state) return null;
  return state.replace(/_/g, " ");
}

export default function AttendanceClient({
  view,
  devices = [],
  initialRows = [],
  initialSummary = null,
  initialError = null,
}) {
  const [deviceId, setDeviceId] = useState("");

  const endpointBase =
    view === "failed"
      ? "/api/gateway/api/v1/attendance/failed"
      : view === "unmatched"
      ? "/api/gateway/api/v1/attendance/unmatched"
      : "/api/gateway/api/v1/attendance";

  const qs = new URLSearchParams({ limit: "200" });
  if (deviceId) qs.set("device_id", deviceId);

  const { data, error, loading, reload } = usePoll(
    `${endpointBase}?${qs.toString()}`,
    5000,
    deviceId ? null : { attendance: initialRows }
  );

  const summaryQs = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : "";
  const { data: summaryData } = usePoll(
    `/api/gateway/api/v1/attendance/summary${summaryQs}`,
    15000,
    deviceId ? null : { summary: initialSummary }
  );

  const rows = data?.attendance || [];
  const summary = summaryData?.summary || initialSummary || {};
  const activeError = error || initialError;

  return (
    <>
      <div className="stat-grid">
        <div className="stat">
          <div className="stat-label">Total Check-ins</div>
          <div className="stat-val">{summary.total ?? rows.length}</div>
          <div className="stat-hint">recorded via ADMS</div>
        </div>
        <div className="stat">
          <div className="stat-label">Today (IST)</div>
          <div className="stat-val tone-ok">{summary.today ?? 0}</div>
          <div className="stat-hint">since midnight IST</div>
        </div>
        <div className="stat">
          <div className="stat-label">Matched</div>
          <div className="stat-val tone-ok">{summary.matched ?? 0}</div>
          <div className="stat-hint">{summary.delivered ?? 0} synced to GymOS</div>
        </div>
        <div className="stat">
          <div className="stat-label">Unmapped PINs</div>
          <div className={`stat-val ${(summary.unmatched || 0) > 0 ? "tone-warn" : ""}`}>
            {summary.unmatched ?? 0}
          </div>
          <div className="stat-hint">
            {(summary.failed || 0) > 0 ? `${summary.failed} failed syncs` : "link PIN to member"}
          </div>
        </div>
      </div>

      <div className="filter-bar">
        <select
          className="select"
          value={deviceId}
          onChange={(e) => setDeviceId(e.target.value)}
        >
          <option value="">All devices ({devices.length})</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.device_name ? `${d.device_name} (${d.serial_number})` : d.serial_number}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-sm" onClick={reload} disabled={loading}>
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {activeError && <div className="alert alert-error">{activeError}</div>}

      <div className="card">
        <div className="card-head">
          <h2 className="card-title">
            {view === "failed"
              ? "Failed Sync Logs"
              : view === "unmatched"
              ? "Unmapped Check-in Logs"
              : "Attendance Logs"}
          </h2>
          <span className="card-meta">Auto-refreshes every 5s · {rows.length} shown</span>
        </div>
        <div className="card-body tight">
          {loading && !data ? (
            <div className="loading">
              <span className="spinner" /> Loading…
            </div>
          ) : rows.length === 0 && !activeError ? (
            <div className="empty">
              {view === "failed"
                ? "No failed syncs. All check-ins are up to date."
                : view === "unmatched"
                ? "No unmapped check-ins. Every device PIN is linked to a member."
                : "No check-ins received yet. Open a device and click Pull Attendance on its Attendance tab, or punch on the terminal."}
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Device</th>
                    <th>Device PIN</th>
                    <th>Name</th>
                    <th>Verify / State</th>
                    <th>Match</th>
                    <th>Sync</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.id}>
                      <td className="timeline-time">
                        {formatDateTime(a.punched_at, a.device_timezone || "Asia/Kolkata")}
                      </td>
                      <td>
                        {a.device_id ? (
                          <Link href={`/devices/${a.device_id}`} className="row-link mono">
                            {a.device_name || a.device_serial || `${a.device_id.slice(0, 8)}…`}
                          </Link>
                        ) : (
                          <span className="mono dim">{a.device_serial || "—"}</span>
                        )}
                        {a.device_name && a.device_serial && (
                          <div className="faint mono" style={{ fontSize: 11 }}>
                            {a.device_serial}
                          </div>
                        )}
                      </td>
                      <td className="mono">{a.device_user_id || "—"}</td>
                      <td>
                        <div>{displayAttendanceName(a, "—")}</div>
                        {a.member_code && (
                          <div className="faint mono" style={{ fontSize: 11 }}>
                            {a.member_code}
                          </div>
                        )}
                      </td>
                      <td className="dim">
                        {[friendlyState(a.punch_state), a.verify_method].filter(Boolean).join(" · ") || "—"}
                      </td>
                      <td>
                        <StatusBadge status={a.match_status} />
                      </td>
                      <td>
                        <StatusBadge status={a.delivery_status || "pending"} />
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {a.device_id && a.match_status === "unmatched" && (
                          <Link href={`/devices/${a.device_id}?tab=members`} className="btn btn-sm">
                            Link member →
                          </Link>
                        )}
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
