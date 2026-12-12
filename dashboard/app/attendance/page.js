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

export default async function AttendancePage({ searchParams }) {
  const sp = await searchParams;
  const view = sp.view || "all";

  let rows = [];
  let error = null;
  try {
    if (view === "failed") {
      ({ attendance: rows } = await api.failedAttendance({ limit: 200 }));
    } else if (view === "unmatched") {
      ({ attendance: rows } = await api.unmatched({ limit: 200 }));
    } else {
      ({ attendance: rows } = await api.attendanceAll({ limit: 200 }));
    }
  } catch (err) {
    error = err.message;
  }

  const subtitle =
    view === "failed"
      ? "Check-ins that could not be synced to GymOS"
      : view === "unmatched"
      ? "Check-ins from device PINs not yet linked to a member"
      : "All check-ins received from devices";

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Attendance</h1>
          <p className="page-sub">{subtitle}</p>
        </div>
        <div className="page-actions">
          <div className="segmented">
            <Link
              href="/attendance?view=all"
              className={`segmented-btn${view === "all" ? " active" : ""}`}
            >
              All
            </Link>
            <Link
              href="/attendance?view=unmatched"
              className={`segmented-btn${view === "unmatched" ? " active" : ""}`}
            >
              Unmapped PINs
            </Link>
            <Link
              href="/attendance?view=failed"
              className={`segmented-btn${view === "failed" ? " active" : ""}`}
            >
              Failed Syncs
            </Link>
          </div>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="card">
        <div className="card-body tight">
          {rows.length === 0 && !error ? (
            <div className="empty">
              {view === "failed"
                ? "No failed syncs. All check-ins are up to date."
                : view === "unmatched"
                ? "No unmapped check-ins. Every device PIN is linked to a member."
                : "No check-ins received yet. Use Pull Check-ins on the device page, or wait for a punch."}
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
                    <th>Verify</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.id}>
                      <td className="timeline-time">{fmt(a.punched_at)}</td>
                      <td>
                        {a.device_id ? (
                          <Link href={`/devices/${a.device_id}`} className="row-link mono">
                            {a.device_serial || `${a.device_id.slice(0, 8)}…`}
                          </Link>
                        ) : (
                          <span className="mono dim">{a.device_serial || "—"}</span>
                        )}
                      </td>
                      <td className="mono">{a.device_user_id || "—"}</td>
                      <td>{a.member_name || a.device_user_name || "—"}</td>
                      <td className="dim">
                        {[a.punch_state?.replace(/_/g, " "), a.verify_method].filter(Boolean).join(" · ") || "—"}
                      </td>
                      <td>
                        <StatusBadge status={view === "failed" ? a.delivery_status : a.match_status} />
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {a.device_id && view !== "all" && (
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
