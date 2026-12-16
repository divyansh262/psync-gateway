import Link from "next/link";
import { api } from "@/lib/api";
import AttendanceClient from "./AttendanceClient";

export const dynamic = "force-dynamic";

export default async function AttendancePage({ searchParams }) {
  const sp = await searchParams;
  const view = sp.view || "all";

  let rows = [];
  let devices = [];
  let summary = null;
  let error = null;

  try {
    const [attRes, sumRes, devRes] = await Promise.all([
      view === "failed"
        ? api.failedAttendance({ limit: 200 })
        : view === "unmatched"
        ? api.unmatched({ limit: 200 })
        : api.attendanceAll({ limit: 200 }),
      api.attendanceSummary(),
      api.devices({ limit: 200 }),
    ]);
    rows = attRes.attendance || [];
    summary = sumRes.summary || null;
    devices = devRes.devices || [];
  } catch (err) {
    error = err.message;
  }

  const subtitle =
    view === "failed"
      ? "Check-ins that could not be synced to GymOS"
      : view === "unmatched"
      ? "Check-ins from device PINs not yet linked to a member"
      : "Live attendance logs received from ADMS devices";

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

      <AttendanceClient
        view={view}
        devices={devices}
        initialRows={rows}
        initialSummary={summary}
        initialError={error}
      />
    </>
  );
}
