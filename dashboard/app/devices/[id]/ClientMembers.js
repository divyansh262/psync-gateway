"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiAction, usePoll } from "@/lib/usePoll";
import { cleanDeviceName } from "@/lib/format";

export default function ClientMembers({ id, device }) {
  const router = useRouter();
  const { data, loading, reload } = usePoll(`/api/gateway/api/v1/devices/${id}/members`, 15000);
  const { data: usersData, loading: usersLoading, reload: reloadUsers } = usePoll(
    `/api/gateway/api/v1/devices/${id}/users`,
    10000
  );
  const gymMembersUrl = device?.gym_id
    ? `/api/gateway/api/v1/gymos/members?gym_id=${encodeURIComponent(device.gym_id)}${device.branch_id ? `&branch_id=${encodeURIComponent(device.branch_id)}` : ""}`
    : null;
  const [gymMembers, setGymMembers] = useState([]);
  useEffect(() => {
    if (!gymMembersUrl) {
      setGymMembers([]);
      return;
    }
    let alive = true;
    fetch(gymMembersUrl, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (alive && json?.members) setGymMembers(json.members);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [gymMembersUrl]);
  const mappings = data?.mappings || [];
  const deviceUsers = usersData?.users || [];
  const mappedPins = new Set(mappings.map((m) => String(m.device_user_id)));
  const needsClaim = !device?.gym_id;

  const [userId, setUserId] = useState("");
  const [memberId, setMemberId] = useState("");
  const [memberCode, setMemberCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [memberFilter, setMemberFilter] = useState("");
  const [msg, setMsg] = useState(null);
  const [pullMsg, setPullMsg] = useState(null);
  const [editingPin, setEditingPin] = useState(null);
  const [editingName, setEditingName] = useState("");
  const [busy, setBusy] = useState(false);

  async function saveDeviceUserName(e, deviceUserId) {
    e.preventDefault();
    setBusy(true);
    setPullMsg(null);
    try {
      await apiAction(
        `/api/gateway/api/v1/devices/${id}/users/${encodeURIComponent(deviceUserId)}`,
        { method: "PATCH", body: { name: editingName.trim() || null } }
      );
      setEditingPin(null);
      setEditingName("");
      reloadUsers();
      router.refresh();
    } catch (err) {
      setPullMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function autoMap() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await apiAction(`/api/gateway/api/v1/devices/${id}/auto-map`, { body: {} });
      setMsg({
        ok: true,
        text: `Auto-mapped ${res.mapped ?? 0} member(s) by PIN and forwarded ${res.reconciled ?? 0} past punch(es).`,
      });
      reload();
      reloadUsers();
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function pullCommand(commandType, label) {
    setBusy(true);
    setPullMsg(null);
    try {
      await apiAction(`/api/gateway/api/v1/devices/${id}/commands`, {
        body: { command_type: commandType, payload: {} },
      });
      setPullMsg({ ok: true, text: `Queued ${label}. Data will update after the device polls.` });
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
            {!needsClaim && (
              <button className="btn btn-sm" onClick={autoMap} disabled={busy}>
                Auto-Match by PIN
              </button>
            )}
            <button className="btn btn-sm" onClick={() => pullCommand("pull_biodata", "DATA QUERY biodata")} disabled={busy}>
              Pull Biometrics
            </button>
            <button className="btn btn-sm btn-primary" onClick={() => pullCommand("pull_users", "DATA QUERY USERINFO")} disabled={busy}>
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
                    <th>Card / Grp</th>
                    <th>Biometrics</th>
                    <th>Privilege</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {deviceUsers.map((u) => {
                    const isLinked = mappedPins.has(String(u.device_user_id));
                    const priLabel =
                      u.privilege === "14" ? "Admin (14)"
                      : u.privilege === "6" ? "Manager (6)"
                      : u.privilege === "2" ? "Enroller (2)"
                      : u.privilege === "0" ? "User (0)"
                      : u.privilege ?? "—";
                    const bioParts = [];
                    if (u.fingerprint_count > 0) bioParts.push(`FP ×${u.fingerprint_count}`);
                    if (u.face_count > 0) bioParts.push(`Face ×${u.face_count}`);
                    if (u.palm_count > 0) bioParts.push(`Palm ×${u.palm_count}`);
                    if (u.photo_count > 0) bioParts.push("Photo");
                    if (u.has_password) bioParts.push("PIN/Pwd");
                    const deviceName = cleanDeviceName(u.name, u.raw_name);
                    const displayName = u.linked_full_name || deviceName || "—";
                    const isEditing = editingPin === u.device_user_id;
                    return (
                      <tr key={u.id}>
                        <td className="mono">{u.device_user_id}</td>
                        <td>
                          {isEditing ? (
                            <form
                              onSubmit={(e) => saveDeviceUserName(e, u.device_user_id)}
                              style={{ display: "flex", gap: 6, alignItems: "center" }}
                            >
                              <input
                                className="input"
                                style={{ minWidth: 140, padding: "4px 8px" }}
                                value={editingName}
                                onChange={(e) => setEditingName(e.target.value)}
                                placeholder={`Member #${u.device_user_id}`}
                                autoFocus
                              />
                              <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
                                Save
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={busy}
                                onClick={() => {
                                  setEditingPin(null);
                                  setEditingName("");
                                }}
                              >
                                Cancel
                              </button>
                            </form>
                          ) : (
                            <div className={displayName === "—" ? "dim" : undefined}>
                              {displayName}
                            </div>
                          )}
                          {u.raw_meta?.TZ && (
                            <div className="faint mono" style={{ fontSize: 11 }}>
                              TZ {u.raw_meta.TZ}
                            </div>
                          )}
                        </td>
                        <td className="mono dim">
                          <div>{u.card || "—"}</div>
                          {u.group_id && (
                            <div className="faint" style={{ fontSize: 11 }}>
                              Grp {u.group_id}
                            </div>
                          )}
                        </td>
                        <td className="dim">
                          {bioParts.length ? bioParts.join(" · ") : "—"}
                        </td>
                        <td className="mono dim">{priLabel}</td>
                        <td>
                          <span className={`badge ${isLinked ? "tone-ok" : "tone-info"}`}>
                            {isLinked ? "Linked" : "Unlinked"}
                          </span>
                        </td>
                        <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                          {!u.linked_full_name && !isEditing && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ marginRight: !isLinked && !needsClaim ? 6 : 0 }}
                              onClick={() => {
                                setEditingPin(u.device_user_id);
                                setEditingName(deviceName || "");
                              }}
                            >
                              {deviceName ? "Edit Name" : "Set Name"}
                            </button>
                          )}
                          {!isLinked && !needsClaim && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setUserId(u.device_user_id);
                                if (deviceName) setFullName(deviceName);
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
            {gymMembers.length > 0 && (
              <div className="form-row">
                <label>Pick Gym Member</label>
                <input
                  className="input"
                  style={{ marginBottom: 6 }}
                  disabled={needsClaim}
                  value={memberFilter}
                  onChange={(e) => setMemberFilter(e.target.value)}
                  placeholder="Search member by name, phone, PIN, or code…"
                />
                <select
                  className="input"
                  disabled={needsClaim}
                  value={memberId}
                  onChange={(e) => {
                    const selected = gymMembers.find((m) => m.id === e.target.value);
                    setMemberId(e.target.value);
                    if (selected) {
                      setFullName(selected.full_name || "");
                      setMemberCode(selected.member_code || "");
                      if (!userId && (selected.biometric_pin || selected.member_code)) {
                        setUserId(selected.biometric_pin || selected.member_code || "");
                      }
                    }
                  }}
                >
                  <option value="">Select member…</option>
                  {gymMembers
                    .filter((m) => {
                      const q = memberFilter.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        (m.full_name || "").toLowerCase().includes(q) ||
                        (m.phone || "").includes(q) ||
                        (m.biometric_pin || "").toLowerCase().includes(q) ||
                        (m.member_code || "").toLowerCase().includes(q)
                      );
                    })
                    .slice(0, 100)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.full_name}
                        {m.biometric_pin ? ` (PIN ${m.biometric_pin})` : m.member_code ? ` (${m.member_code})` : ""}
                      </option>
                    ))}
                </select>
              </div>
            )}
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
