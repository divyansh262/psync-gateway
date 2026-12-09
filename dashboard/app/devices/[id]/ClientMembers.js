"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiAction, usePoll } from "@/lib/usePoll";

export default function ClientMembers({ id, device }) {
  const router = useRouter();
  const { data, loading, reload } = usePoll(`/api/gateway/api/v1/devices/${id}/members`, 15000);
  const { data: usersData, loading: usersLoading, reload: reloadUsers } = usePoll(
    `/api/gateway/api/v1/devices/${id}/users`,
    10000
  );
  const mappings = data?.mappings || [];
  const deviceUsers = usersData?.users || [];
  const mappedPins = new Set(mappings.map((m) => String(m.device_user_id)));
  const needsClaim = !device?.gym_id;

  const [userId, setUserId] = useState("");
  const [memberId, setMemberId] = useState("");
  const [memberCode, setMemberCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [msg, setMsg] = useState(null);
  const [pullMsg, setPullMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function pullFromDevice() {
    setBusy(true);
    setPullMsg(null);
    try {
      await apiAction(`/api/gateway/api/v1/devices/${id}/commands`, {
        body: { command_type: "pull_users", payload: {} },
      });
      setPullMsg({ ok: true, text: "Queued DATA QUERY USERINFO. Users will appear after the device's next ~30s poll." });
      setTimeout(reloadUsers, 5000);
    } catch (err) {
      setPullMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  }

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
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <h2 className="card-title">Enrolled on Device ({deviceUsers.length})</h2>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-sm" onClick={reloadUsers} disabled={busy}>
              Refresh
            </button>
            <button className="btn btn-sm btn-primary" onClick={pullFromDevice} disabled={busy}>
              Pull Users from Device
            </button>
          </div>
        </div>
        <div className="card-body tight">
          {pullMsg && (
            <div className={`alert ${pullMsg.ok ? "alert-ok" : "alert-error"}`} style={{ margin: 12 }}>
              {pullMsg.text}
            </div>
          )}
          {usersLoading && !usersData ? (
            <div className="loading">
              <span className="spinner" /> Loading…
            </div>
          ) : deviceUsers.length === 0 ? (
            <div className="empty">
              No device users reported yet. Click &ldquo;Pull Users from Device&rdquo; or enroll/update a user on the machine.
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>PIN</th>
                    <th>Name</th>
                    <th>Card</th>
                    <th>Privilege</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {deviceUsers.map((u) => {
                    const isLinked = mappedPins.has(String(u.device_user_id));
                    return (
                      <tr key={u.id}>
                        <td className="mono">{u.device_user_id}</td>
                        <td>{u.name || "—"}</td>
                        <td className="mono dim">{u.card || "—"}</td>
                        <td className="mono dim">{u.privilege ?? "—"}</td>
                        <td>
                          <span className={`badge ${isLinked ? "tone-ok" : "tone-info"}`}>
                            {isLinked ? "Linked" : "Unlinked"}
                          </span>
                        </td>
                        <td style={{ textAlign: "right" }}>
                          {!isLinked && !needsClaim && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setUserId(u.device_user_id);
                                if (u.name) setFullName(u.name);
                              }}
                            >
                              Select PIN
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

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
    </>
  );
}
