"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiAction, usePoll } from "@/lib/usePoll";

export default function ClientMembers({ id, device }) {
  const router = useRouter();
  const { data, loading, reload } = usePoll(`/api/gateway/api/v1/devices/${id}/members`, 15000);
  const mappings = data?.mappings || [];
  const needsClaim = !device?.gym_id;

  const [userId, setUserId] = useState("");
  const [memberId, setMemberId] = useState("");
  const [memberCode, setMemberCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function add(e) {
    e.preventDefault();
    if (needsClaim) {
      setMsg({ ok: false, text: "Assign this device to a gym first." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await apiAction(`/api/gateway/api/v1/devices/${id}/members`, {
        body: {
          device_user_id: userId,
          member_id: memberId,
          member_code: memberCode || undefined,
          full_name: fullName || undefined,
        },
      });
      setMsg({ ok: true, text: "Member linked." });
      setUserId("");
      setMemberId("");
      setMemberCode("");
      setFullName("");
      reload();
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function remove(deviceUserId) {
    if (!confirm(`Unlink PIN "${deviceUserId}"?`)) return;
    setBusy(true);
    setMsg(null);
    try {
      await apiAction(
        `/api/gateway/api/v1/devices/${id}/members/${encodeURIComponent(deviceUserId)}`,
        { method: "DELETE" }
      );
      setMsg({ ok: true, text: "Member unlinked." });
      reload();
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid-2">
      <div className="card">
        <div className="card-head">
          <h2 className="card-title">Link Member</h2>
        </div>
        <div className="card-body">
          {needsClaim && (
            <div className="alert alert-error">
              Assign this device to a gym first before linking members.
            </div>
          )}
          <form onSubmit={add}>
            <div className="form-row">
              <label>Device PIN</label>
              <input
                className="input mono"
                required
                disabled={needsClaim}
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                placeholder="1001"
              />
            </div>
            <div className="form-row">
              <label>Member ID</label>
              <input
                className="input mono"
                required
                disabled={needsClaim}
                value={memberId}
                onChange={(e) => setMemberId(e.target.value)}
                placeholder="Member UUID"
              />
            </div>
            <div className="form-row">
              <label>Full Name (optional)</label>
              <input
                className="input"
                disabled={needsClaim}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Jane Doe"
              />
            </div>
            <div className="form-row">
              <label>Member Code (optional)</label>
              <input
                className="input mono"
                disabled={needsClaim}
                value={memberCode}
                onChange={(e) => setMemberCode(e.target.value)}
                placeholder="GYM-001"
              />
            </div>
            <div className="form-actions">
              <button className="btn btn-primary" disabled={busy || needsClaim} type="submit">
                {busy ? "Saving…" : "Link Member"}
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
          <h2 className="card-title">Linked Members ({mappings.length})</h2>
          <button className="btn btn-sm" onClick={reload}>
            Refresh
          </button>
        </div>
        <div className="card-body tight">
          {loading && !data ? (
            <div className="loading">
              <span className="spinner" /> Loading…
            </div>
          ) : mappings.length === 0 ? (
            <div className="empty">No members linked to this device yet.</div>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>PIN</th>
                    <th>Member</th>
                    <th>Code</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {mappings.map((m) => (
                    <tr key={m.id}>
                      <td className="mono">{m.device_user_id}</td>
                      <td>
                        <div>{m.full_name || "—"}</div>
                        <div className="faint mono" style={{ fontSize: 11 }}>
                          {m.member_id.slice(0, 8)}…
                        </div>
                      </td>
                      <td className="mono dim">{m.member_code || "—"}</td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          className="btn btn-sm btn-danger"
                          disabled={busy}
                          onClick={() => remove(m.device_user_id)}
                        >
                          Remove
                        </button>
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
