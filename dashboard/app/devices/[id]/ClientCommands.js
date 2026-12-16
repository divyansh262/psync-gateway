"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiAction, usePoll } from "@/lib/usePoll";
import StatusBadge from "@/components/StatusBadge";

// ADMS command list supported by ZKTeco / eSSL firmware.
const COMMAND_TYPES = [
  ["pull_attendance", "Pull attendance logs from device"],
  ["reset_stamps", "Reset attendance sync stamp"],
  ["pull_users", "Pull enrolled users from device"],
  ["pull_biodata", "Pull biometric templates from device"],
  ["pull_userpic", "Pull user photos from device"],
  ["pull_options", "Pull device options"],
  ["pull_logs", "Pull all device logs (LOG)"],
  ["check", "Trigger check-in / sync"],
  ["read_info", "Read device info"],
  ["set_time", "Sync device clock"],
  ["sync_users", "Sync users to device"],
  ["disable_user", "Disable a user on device"],
  ["enable_user", "Enable a user on device"],
  ["delete_user", "Delete a user from device"],
  ["clear_logs", "Clear device attendance logs"],
  ["reboot", "Reboot device"],
];

const NEEDS_PIN = new Set(["disable_user", "enable_user", "delete_user"]);

export default function ClientCommands({ id }) {
  const router = useRouter();
  const [type, setType] = useState("read_info");
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const { data, loading, reload } = usePoll(`/api/gateway/api/v1/devices/${id}/commands`, 8000);
  const commands = data?.commands || [];

  async function enqueue(e) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const payload = NEEDS_PIN.has(type) && pin.trim() ? { deviceUserId: pin.trim() } : {};
      await apiAction(`/api/gateway/api/v1/devices/${id}/commands`, {
        body: { command_type: type, payload },
      });
      setMsg({ ok: true, text: "Command queued. It will run on the device's next poll." });
      setPin("");
      reload();
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function retry(cmdId) {
    setBusy(true);
    setMsg(null);
    try {
      await apiAction(`/api/gateway/api/v1/commands/${cmdId}/retry`);
      setMsg({ ok: true, text: "Command queued again." });
      reload();
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  }

  // Labels for command types no longer offered (shown in history only).
  const labelFor = (t) =>
    COMMAND_TYPES.find(([v]) => v === t)?.[1] ||
    { pull_attendance: "Pull attendance logs from device", reset_stamps: "Reset attendance sync stamp" }[t] ||
    t;

  return (
    <div className="grid-2">
      <div className="card">
        <div className="card-head">
          <h2 className="card-title">Send Command</h2>
        </div>
        <div className="card-body">
          <form onSubmit={enqueue}>
            <div className="form-row">
              <label>Action</label>
              <select className="select" value={type} onChange={(e) => setType(e.target.value)}>
                {COMMAND_TYPES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            {NEEDS_PIN.has(type) && (
              <div className="form-row">
                <label>Device PIN</label>
                <input
                  className="input mono"
                  required
                  placeholder="e.g. 1001"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                />
              </div>
            )}
            <div className="form-actions">
              <button className="btn btn-primary" disabled={busy} type="submit">
                {busy ? "Sending…" : "Send Command"}
              </button>
            </div>
          </form>
          {msg && (
            <div className={`alert ${msg.ok ? "alert-ok" : "alert-error"}`} style={{ marginTop: 12, marginBottom: 0 }}>
              {msg.text}
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2 className="card-title">Recent Commands</h2>
          <button className="btn btn-sm" onClick={reload}>
            Refresh
          </button>
        </div>
        <div className="card-body tight">
          {loading && !data ? (
            <div className="loading">
              <span className="spinner" /> Loading…
            </div>
          ) : commands.length === 0 ? (
            <div className="empty">No commands sent yet.</div>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Command</th>
                    <th>Status</th>
                    <th>Sent</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {commands.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <div>{labelFor(c.command_type)}</div>
                        {c.command_payload?.deviceUserId && (
                          <div className="faint mono" style={{ fontSize: 11.5 }}>
                            PIN {c.command_payload.deviceUserId}
                          </div>
                        )}
                      </td>
                      <td>
                        <StatusBadge status={c.status} />
                      </td>
                      <td className="timeline-time">
                        {new Date(c.created_at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {["FAILED", "EXPIRED", "SENT"].includes(c.status) && (
                          <button className="btn btn-sm" disabled={busy} onClick={() => retry(c.id)}>
                            Retry
                          </button>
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
    </div>
  );
}
