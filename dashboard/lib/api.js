// Server-side API client for React Server Components.
const BASE = () => process.env.GATEWAY_API_URL || "http://127.0.0.1:18081";
const TOKEN = () => process.env.GATEWAY_API_TOKEN || "";

export class GatewayError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request(path, init = {}) {
  const res = await fetch(`${BASE()}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${TOKEN()}`,
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
    cache: "no-store",
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    const err = data?.error || {};
    throw new GatewayError(
      res.status,
      err.code || `HTTP_${res.status}`,
      err.message || `Gateway request failed (${res.status})`,
      err.details
    );
  }
  return data;
}

export const api = {
  // Health (public, no auth needed but harmless with it)
  ready: () => request("/health/ready"),

  // Devices
  devices: (params = {}) =>
    request(`/api/v1/devices${qs(params)}`),
  discovered: (params = {}) =>
    request(`/api/v1/devices/discovered${qs(params)}`),
  device: (id) => request(`/api/v1/devices/${id}`),
  deviceHealth: (id) => request(`/api/v1/devices/${id}/health`),
  deviceStats: (id) => request(`/api/v1/devices/${id}/statistics`),
  telemetry: (id) => request(`/api/v1/devices/${id}/telemetry`),
  heartbeats: (id) => request(`/api/v1/devices/${id}/heartbeats`),
  events: (id) => request(`/api/v1/devices/${id}/events`),
  attendance: (id, params = {}) =>
    request(`/api/v1/devices/${id}/attendance${qs(params)}`),
  commands: (id) => request(`/api/v1/devices/${id}/commands`),
  mappings: (id) => request(`/api/v1/devices/${id}/members`),
  deviceUsers: (id) => request(`/api/v1/devices/${id}/users`),
  biometrics: (id, params = {}) => request(`/api/v1/devices/${id}/biometrics${qs(params)}`),
  operationLogs: (id, params = {}) => request(`/api/v1/devices/${id}/operation-logs${qs(params)}`),
  photos: (id, params = {}) => request(`/api/v1/devices/${id}/photos${qs(params)}`),

  // Attendance queues
  incoming: () => request(`/api/v1/attendance/incoming`),
  attendanceSummary: (params = {}) => request(`/api/v1/attendance/summary${qs(params)}`),
  attendanceAll: (params = {}) => request(`/api/v1/attendance${qs(params)}`),
  unmatched: (params = {}) => request(`/api/v1/attendance/unmatched${qs(params)}`),
  failedAttendance: (params = {}) => request(`/api/v1/attendance/failed${qs(params)}`),

  // Alerts + metrics
  alerts: (params = {}) => request(`/api/v1/alerts${qs(params)}`),
  metrics: async () => {
    const res = await fetch(`${BASE()}/api/v1/metrics`, {
      headers: { authorization: `Bearer ${TOKEN()}` },
      cache: "no-store",
    });
    if (!res.ok) throw new GatewayError(res.status, "METRICS", "metrics fetch failed");
    return parsePrometheus(await res.text());
  },
};

function qs(params) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

// Minimal Prometheus text parser -> { name: { labelsKey: value } }
export function parsePrometheus(text) {
  const out = {};
  for (const line of text.split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{[^}]*\})?\s+([^\s]+)/);
    if (!m) continue;
    const [, name, labelStr, valueStr] = m;
    const value = Number(valueStr);
    if (Number.isNaN(value)) continue;
    const labels = {};
    if (labelStr) {
      for (const pair of labelStr.slice(1, -1).split(",")) {
        const eq = pair.indexOf("=");
        if (eq < 0) continue;
        labels[pair.slice(0, eq)] = pair.slice(eq + 1).replace(/^"|"$/g, "");
      }
    }
    const key = Object.entries(labels)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join(",");
    if (!out[name]) out[name] = {};
    out[name][key] = value;
  }
  return out;
}

// Aggregate device counts by status from the devices list (client of metrics too).
export function countByStatus(devices) {
  const counts = {};
  for (const d of devices) counts[d.status] = (counts[d.status] || 0) + 1;
  return counts;
}
