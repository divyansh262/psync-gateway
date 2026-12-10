// Client for the additive GymOS gateway API. The gateway NEVER touches the GymOS
// database directly; all cross-system calls are authenticated HTTP with a shared
// secret. Every call is bounded by a timeout and returns a structured result.
export function createGymosClient(config, logger) {
  const base = config.GYMOS_BASE_URL.replace(/\/$/, "");
  const secret = config.GYMOS_SHARED_SECRET;
  const timeout = config.GYMOS_TIMEOUT_MS;

  async function call(method, path, body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          "x-gateway-secret": secret,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl.signal,
      });
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
      if (!res.ok) {
        const err = new Error(`GymOS ${method} ${path} -> ${res.status}`);
        err.status = res.status;
        err.body = json || text;
        throw err;
      }
      return json;
    } catch (err) {
      if (err.name === "AbortError") err.code = "GYMOS_TIMEOUT";
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    // Confirm a gym/branch exists and is claimable. Returns {ok, gym, branch}.
    async resolveGym(gymId, branchId) {
      const q = new URLSearchParams({ gym_id: gymId });
      if (branchId) q.set("branch_id", branchId);
      return call("GET", `/api/gateway/gyms?${q.toString()}`);
    },
    // Members for mapping (id, member_code, biometric_pin, full_name, branch_id).
    async listMembers(gymId, branchId) {
      const q = new URLSearchParams({ gym_id: gymId });
      if (branchId) q.set("branch_id", branchId);
      return call("GET", `/api/gateway/members?${q.toString()}`);
    },
    // Resolve a single member by biometric PIN / member_code.
    async resolveMemberByPin(gymId, pin, branchId) {
      const q = new URLSearchParams({ gym_id: gymId, pin: String(pin) });
      if (branchId) q.set("branch_id", branchId);
      return call("GET", `/api/gateway/members/resolve?${q.toString()}`);
    },
    // Forward one attendance event. GymOS dedupes on source_event_id.
    async pushAttendance(event) {
      return call("POST", "/api/gateway/attendance", event);
    },
    // Optional: notify GymOS of a device status change (best-effort).
    async notifyDeviceStatus(payload) {
      try {
        return await call("POST", "/api/gateway/devices/status", payload);
      } catch (err) {
        logger?.warn({ err: err.message }, "gymos device status notify failed");
        return null;
      }
    },
  };
}
