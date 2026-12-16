import Link from "next/link";
import { api } from "@/lib/api";
import StatusBadge from "@/components/StatusBadge";
import StatCard from "@/components/StatCard";
import DeviceActions from "./DeviceActions";
import DeviceTab from "./DeviceTab";
import ClientCommands from "./ClientCommands";
import ClientMembers from "./ClientMembers";

export const dynamic = "force-dynamic";

function fmt(iso) {
  if (!iso) return "never";
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function DeviceDetailPage({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const tab = sp.tab || "overview";

  let device = null;
  let health = null;
  let stats = null;
  let tabData = null;
  let error = null;

  try {
    device = (await api.device(id)).device;
  } catch (err) {
    error = err.message;
  }

  if (error) {
    return (
      <>
        <div className="breadcrumb">
          <Link href="/devices">Devices</Link>
          <span>/</span>
          <span>Not found</span>
        </div>
        <div className="alert alert-error">{error}</div>
      </>
    );
  }

  try {
    const fetches = [api.deviceHealth(id), api.deviceStats(id)];
    if (tab === "attendance" || tab === "heartbeats" || tab === "operation-logs") {
      fetches.push(
        tab === "attendance"
          ? api.attendance(id, { limit: 200 })
          : tab === "operation-logs"
          ? api.operationLogs(id, { limit: 200 })
          : api.heartbeats(id)
      );
    }
    const results = await Promise.all(fetches);
    health = results[0];
    stats = results[1];
    if (results.length > 2) tabData = results[2];
  } catch {
    /* health optional */
  }

  const tabs = [
    ["overview", "Overview"],
    ["attendance", "Attendance"],
    ["members", "Members"],
    ["heartbeats", "Activity"],
    ["operation-logs", "Op Logs"],
    ["commands", "Commands"],
  ];

  const hardware = [device.manufacturer, device.model].filter(Boolean).join(" ");

  return (
    <>
      <div className="breadcrumb">
        <Link href="/devices">Devices</Link>
        <span>/</span>
        <span>{device.device_name || device.serial_number}</span>
      </div>

      <div className="detail-head">
        <div className="detail-head-info">
          <div className="detail-title">
            <h1>{device.device_name || device.serial_number}</h1>
            <StatusBadge status={device.status} />
          </div>
          <div className="meta-strip">
            {device.device_name && (
              <span className="meta-kv">
                <span className="meta-k">Serial</span>
                <span className="meta-v mono">{device.serial_number}</span>
              </span>
            )}
            {hardware && (
              <span className="meta-kv">
                <span className="meta-k">Model</span>
                <span className="meta-v">{hardware}</span>
              </span>
            )}
            {device.source_ip && (
              <span className="meta-kv">
                <span className="meta-k">IP</span>
                <span className="meta-v mono">{device.source_ip}</span>
              </span>
            )}
            {(device.lan_ip || device.device_info?.lanIp) && (
              <span className="meta-kv">
                <span className="meta-k">LAN IP</span>
                <span className="meta-v mono">{device.lan_ip || device.device_info?.lanIp}</span>
              </span>
            )}
            {device.firmware_version && (
              <span className="meta-kv">
                <span className="meta-k">Firmware</span>
                <span className="meta-v mono">{device.firmware_version}</span>
              </span>
            )}
            <span className="meta-kv">
              <span className="meta-k">Timezone</span>
              <span className="meta-v">{device.timezone}</span>
            </span>
            <span className="meta-kv">
              <span className="meta-k">Last Seen</span>
              <span className="meta-v">{fmt(device.last_seen_at)}</span>
            </span>
            <span className="meta-kv">
              <span className="meta-k">Gym</span>
              <span className="meta-v">
                {device.gym_id ? (
                  <span className="mono">{device.gym_id.slice(0, 8)}…</span>
                ) : (
                  "Unassigned"
                )}
              </span>
            </span>
          </div>
        </div>
        <DeviceActions device={device} />
      </div>

      <div className="tabs">
        {tabs.map(([key, label]) => (
          <Link key={key} href={`/devices/${id}?tab=${key}`} className={`tab${tab === key ? " active" : ""}`}>
            {label}
          </Link>
        ))}
      </div>

      {tab === "overview" && <OverviewTab device={device} health={health} stats={stats} />}
      {(tab === "heartbeats" || tab === "attendance" || tab === "operation-logs") && (
        <DeviceTab id={id} kind={tab} timezone={device.timezone} initialData={tabData} />
      )}
      {tab === "commands" && <ClientCommands id={id} />}
      {tab === "members" && <ClientMembers id={id} device={device} />}
    </>
  );
}

function OverviewTab({ device, health, stats }) {
  const att = stats?.attendance || health?.attendance || {};
  const cond = health?.conditions || {};
  const latestTelemetryInfo = (health?.telemetry || []).find((t) => t.metric_type === "device_info")?.metric_value || {};
  const info = { ...latestTelemetryInfo, ...(device.device_info || {}) };

  return (
    <>
      <div className="stat-grid">
        <StatCard label="Total Check-ins" value={att.total ?? 0} />
        <StatCard label="Matched" value={att.matched ?? 0} tone="ok" />
        <StatCard
          label="Unmapped"
          value={att.unmatched ?? 0}
          tone={(att.unmatched || 0) > 0 ? "warn" : "default"}
        />
        <StatCard label="Last Check-in" value={att.last_punch ? fmt(att.last_punch) : "None"} />
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <h2 className="card-title">Device Hardware &amp; Storage</h2>
        </div>
        <div className="card-body">
          <div className="cond-grid">
            <div className="cond">
              <span className="cond-name">Firmware</span>
              <span className="mono dim">{device.firmware_version || info.firmware || "—"}</span>
            </div>
            <div className="cond">
              <span className="cond-name">Protocol</span>
              <span className="mono dim">
                {[device.protocol, device.protocol_version].filter(Boolean).join(" ") || "—"}
              </span>
            </div>
            <div className="cond">
              <span className="cond-name">LAN IP</span>
              <span className="mono dim">{device.lan_ip || info.lanIp || "—"}</span>
            </div>
            <div className="cond">
              <span className="cond-name">MAC Address</span>
              <span className="mono dim">{info.mac || info.capabilities?.MAC || "—"}</span>
            </div>
            <div className="cond">
              <span className="cond-name">Enrolled Users</span>
              <span className="mono">
                {info.userCount ?? "—"}
                {info.maxUserCount ? ` / ${info.maxUserCount * 1000}` : ""}
              </span>
            </div>
            <div className="cond">
              <span className="cond-name">Fingerprints</span>
              <span className="mono">
                {info.fpCount ?? "—"}
                {info.maxFingerCount ? ` / ${info.maxFingerCount * 1000}` : ""}
              </span>
            </div>
            <div className="cond">
              <span className="cond-name">Faces</span>
              <span className="mono">{info.faceCount ?? "—"}</span>
            </div>
            <div className="cond">
              <span className="cond-name">Logs Stored on Device</span>
              <span className="mono">
                {info.attlogCount ?? info.transactionCount ?? "—"}
                {info.maxAttLogCount ? ` / ${info.maxAttLogCount * 10000}` : ""}
              </span>
            </div>
            <div className="cond">
              <span className="cond-name">Algorithms (FP / Face)</span>
              <span className="mono dim">
                {info.fpAlgVer || info.faceAlgVer
                  ? `${info.fpAlgVer || "—"} / ${info.faceAlgVer || "—"}`
                  : "—"}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2 className="card-title">Status Summary</h2>
        </div>
        <div className="card-body">
          <div className="cond-grid">
            <div className="cond">
              <span className="cond-name">Connection</span>
              <span className={`badge tone-${cond.deviceConnected ? "ok" : "bad"}`}>
                <span className="status-dot" />
                {cond.deviceConnected ? "Connected" : "Waiting"}
              </span>
            </div>
            <div className="cond">
              <span className="cond-name">Recent Activity</span>
              <span className={`badge tone-${cond.deviceCommunicating ? "ok" : "bad"}`}>
                <span className="status-dot" />
                {cond.deviceCommunicating ? "Healthy" : "No recent ping"}
              </span>
            </div>
            <div className="cond">
              <span className="cond-name">Sync Status</span>
              <span className={`badge tone-${cond.attendanceSyncOk ? "ok" : "warn"}`}>
                <span className="status-dot" />
                {cond.attendanceSyncOk ? "Up to date" : "Pending"}
              </span>
            </div>
            <div className="cond">
              <span className="cond-name">Response Speed</span>
              <span className="mono dim">
                {stats?.avgResponseMs != null ? `${Math.round(stats.avgResponseMs)}ms` : "—"}
              </span>
            </div>
          </div>
        </div>
      </div>

      {(health?.alerts || []).length > 0 && (
        <div className="card">
          <div className="card-head">
            <h2 className="card-title">Open Alerts</h2>
          </div>
          <div className="card-body tight">
            <div className="timeline">
              {health.alerts.map((a) => (
                <div className="timeline-item" key={a.id}>
                  <span className="timeline-time">{fmt(a.created_at)}</span>
                  <span className="timeline-main">
                    <StatusBadge status={a.severity} /> <span style={{ marginLeft: 6 }}>{a.message}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
