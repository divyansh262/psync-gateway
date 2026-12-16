import Link from "next/link";
import { api, countByStatus } from "@/lib/api";
import { displayAttendanceName, formatDateTime } from "@/lib/format";
import StatCard from "@/components/StatCard";
import StatusBadge from "@/components/StatusBadge";

export const dynamic = "force-dynamic";

function fmtAgo(iso) {
  if (!iso) return "never";
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export default async function OverviewPage() {
  let ready = null;
  let devices = [];
  let discovered = [];
  let alerts = [];
  let unmatched = [];
  let recentAttendance = [];
  let attendanceSummary = null;
  let error = null;

  try {
    [
      ready,
      { devices },
      { devices: discovered },
      { alerts },
      { attendance: unmatched },
      { attendance: recentAttendance },
      { summary: attendanceSummary },
    ] = await Promise.all([
      api.ready(),
      api.devices({ limit: 500 }),
      api.discovered({ limit: 100 }),
      api.alerts({ status: "open" }),
      api.unmatched({ limit: 100 }),
      api.attendanceAll({ limit: 15 }),
      api.attendanceSummary(),
    ]);
  } catch (err) {
    error = err.message;
  }

  const counts = countByStatus(devices);
  const online = counts.ACTIVE || 0;
  const offlineOrErr = (counts.OFFLINE || 0) + (counts.ERROR || 0);
  const openAlerts = alerts.length;

  const recent = [...devices]
    .sort((a, b) => new Date(b.last_seen_at || 0) - new Date(a.last_seen_at || 0))
    .slice(0, 8);

  if (error) {
    return (
      <>
        <div className="page-head">
          <div>
            <h1 className="page-title">Overview</h1>
            <p className="page-sub">System status and recent device activity</p>
          </div>
        </div>
        <div className="alert alert-error">
          <div>
            <strong>Could not connect to gateway:</strong> {error}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Overview</h1>
          <p className="page-sub">
            {ready?.status === "ready" ? "All services running normally" : "Gateway degraded"}
            {" · "}
            {devices.length} {devices.length === 1 ? "device" : "devices"} registered
          </p>
        </div>
        <div className="page-actions">
          {discovered.length > 0 && (
            <Link href="/devices?tab=discovered" className="btn">
              Setup new devices ({discovered.length})
            </Link>
          )}
          <Link href="/devices" className="btn btn-primary">
            View devices →
          </Link>
        </div>
      </div>

      <div className="stat-grid">
        <StatCard
          label="Online"
          value={online}
          hint={`of ${devices.length} total`}
          tone={online > 0 ? "ok" : "default"}
        />
        <StatCard
          label="Offline"
          value={offlineOrErr}
          hint={offlineOrErr > 0 ? "check connection" : "all reachable"}
          tone={offlineOrErr > 0 ? "bad" : "default"}
        />
        <StatCard
          label="Open Alerts"
          value={openAlerts}
          hint={openAlerts > 0 ? "needs review" : "none open"}
          tone={openAlerts > 0 ? "warn" : "default"}
        />
        <StatCard
          label="Check-ins Today"
          value={attendanceSummary?.today ?? 0}
          hint={`${attendanceSummary?.total ?? 0} total · ${unmatched.length} unmapped`}
          tone={(attendanceSummary?.today || 0) > 0 ? "ok" : unmatched.length > 0 ? "warn" : "default"}
        />
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-head">
            <h2 className="card-title">Devices</h2>
            <Link href="/devices" className="card-meta" style={{ color: "var(--accent-text)" }}>
              View all →
            </Link>
          </div>
          <div className="card-body tight">
            {recent.length === 0 ? (
              <div className="empty">
                No devices connected yet. Point a biometric terminal to this server to get started.
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Device</th>
                      <th>Status</th>
                      <th>Last Activity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((d) => (
                      <tr key={d.id}>
                        <td>
                          <Link href={`/devices/${d.id}`} className="row-link mono">
                            {d.device_name || d.serial_number}
                          </Link>
                          <div className="faint" style={{ fontSize: 11.5 }}>
                            {d.device_name ? `${d.serial_number} · ` : ""}
                            {[d.manufacturer, d.model].filter(Boolean).join(" ") || "Biometric terminal"}
                          </div>
                        </td>
                        <td>
                          <StatusBadge status={d.status} />
                        </td>
                        <td className="mono dim">{fmtAgo(d.last_seen_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <h2 className="card-title">Open Alerts</h2>
            <Link href="/alerts" className="card-meta" style={{ color: "var(--accent-text)" }}>
              View all →
            </Link>
          </div>
          <div className="card-body tight">
            {alerts.length === 0 ? (
              <div className="empty">No open alerts. Everything looks good.</div>
            ) : (
              <div className="timeline">
                {alerts.slice(0, 8).map((a) => (
                  <div className="timeline-item" key={a.id}>
                    <span className="timeline-time">{fmtAgo(a.created_at)}</span>
                    <span className="timeline-main">
                      <StatusBadge status={a.severity} />{" "}
                      <span style={{ marginLeft: 6 }}>{a.message}</span>
                    </span>
                    <span className="timeline-side">
                      {a.device_id ? (
                        <Link href={`/devices/${a.device_id}`} className="row-link">
                          Open →
                        </Link>
                      ) : null}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <h2 className="card-title">Recent Attendance Logs</h2>
          <Link href="/attendance" className="card-meta" style={{ color: "var(--accent-text)" }}>
            View all →
          </Link>
        </div>
        <div className="card-body tight">
          {recentAttendance.length === 0 ? (
            <div className="empty">
              No attendance logs received yet. Punch on an ADMS-connected device or use Pull Attendance on a device page.
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Device</th>
                    <th>PIN</th>
                    <th>Name</th>
                    <th>Method</th>
                    <th>Match</th>
                    <th>Sync</th>
                  </tr>
                </thead>
                <tbody>
                  {recentAttendance.map((a) => (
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
                      </td>
                      <td className="mono">{a.device_user_id || "—"}</td>
                      <td>{displayAttendanceName(a, "—")}</td>
                      <td className="dim">
                        {[a.punch_state?.replace(/_/g, " "), a.verify_method].filter(Boolean).join(" · ") || "—"}
                      </td>
                      <td>
                        <StatusBadge status={a.match_status} />
                      </td>
                      <td>
                        <StatusBadge status={a.delivery_status || "pending"} />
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
