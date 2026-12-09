import Link from "next/link";
import { api } from "@/lib/api";
import StatusBadge from "@/components/StatusBadge";

export const dynamic = "force-dynamic";

const STATUSES = [
  ["", "All statuses"],
  ["ACTIVE", "Online"],
  ["OFFLINE", "Offline"],
  ["DISCOVERED", "Needs setup"],
  ["CLAIMED", "Ready"],
  ["DISABLED", "Disabled"],
  ["ERROR", "Error"],
];

function fmtAgo(iso) {
  if (!iso) return "never";
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export default async function DevicesPage({ searchParams }) {
  const sp = await searchParams;
  const status = sp.status || "";
  const q = (sp.q || "").toLowerCase();
  const tab = sp.tab || "all";

  let devices = [];
  let discovered = [];
  let error = null;

  try {
    const [all, disc] = await Promise.all([
      api.devices({ limit: 500, status: status || undefined }),
      api.discovered({ limit: 200 }),
    ]);
    devices = all.devices || [];
    discovered = disc.devices || [];
  } catch (err) {
    error = err.message;
  }

  const source = tab === "discovered" ? discovered : devices;
  const filtered = source.filter((d) => {
    if (!q) return true;
    return (
      d.serial_number?.toLowerCase().includes(q) ||
      d.manufacturer?.toLowerCase().includes(q) ||
      d.model?.toLowerCase().includes(q) ||
      d.device_name?.toLowerCase().includes(q)
    );
  });

  function link(params) {
    const u = new URLSearchParams();
    if (params.status ?? status) u.set("status", params.status ?? status);
    if (params.q ?? q) u.set("q", params.q ?? q);
    if (params.tab ?? tab) u.set("tab", params.tab ?? tab);
    const s = u.toString();
    return s ? `/devices?${s}` : "/devices";
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Devices</h1>
          <p className="page-sub">
            {filtered.length} {filtered.length === 1 ? "device" : "devices"}
            {discovered.length > 0 ? ` · ${discovered.length} waiting for setup` : ""}
          </p>
        </div>
        <div className="page-actions">
          <div className="segmented">
            <Link
              href={link({ tab: "all", status: "" })}
              className={`segmented-btn${tab === "all" ? " active" : ""}`}
            >
              All ({devices.length})
            </Link>
            <Link
              href={link({ tab: "discovered", status: "" })}
              className={`segmented-btn${tab === "discovered" ? " active" : ""}`}
            >
              Needs Setup ({discovered.length})
            </Link>
          </div>
        </div>
      </div>

      <div className="filter-bar">
        <input
          className="input filter-search"
          placeholder="Search name, serial, or model…"
          defaultValue={sp.q || ""}
          name="q"
          form="filter-form"
        />
        <select
          className="select"
          defaultValue={status}
          name="status"
          form="filter-form"
        >
          {STATUSES.map(([val, label]) => (
            <option key={val} value={val}>
              {label}
            </option>
          ))}
        </select>
        <button className="btn btn-primary" type="submit" form="filter-form">
          Search
        </button>
        {(q || status) && (
          <Link href={link({ q: "", status: "" })} className="btn">
            Clear
          </Link>
        )}
      </div>

      <form id="filter-form" method="get" action="/devices" hidden>
        <input type="hidden" name="tab" value={tab} />
      </form>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="card">
        <div className="card-body tight">
          {filtered.length === 0 && !error ? (
            <div className="empty">
              {tab === "discovered"
                ? "No devices waiting for setup."
                : "No devices match your search."}
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Device</th>
                    <th>Status</th>
                    <th>Model</th>
                    <th>Last Activity</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <Link href={`/devices/${d.id}`} className="row-link mono">
                          {d.device_name || d.serial_number}
                        </Link>
                        {d.device_name && (
                          <div className="faint mono" style={{ fontSize: 11.5 }}>
                            {d.serial_number}
                          </div>
                        )}
                      </td>
                      <td>
                        <StatusBadge status={d.status} />
                      </td>
                      <td className="dim">
                        {[d.manufacturer, d.model].filter(Boolean).join(" ") || "—"}
                      </td>
                      <td className="mono dim">{fmtAgo(d.last_seen_at)}</td>
                      <td style={{ textAlign: "right" }}>
                        <Link href={`/devices/${d.id}`} className="btn btn-sm">
                          {["DISCOVERED", "UNCLAIMED"].includes(d.status) ? "Setup →" : "Manage →"}
                        </Link>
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
