"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiAction } from "@/lib/usePoll";

export default function DeviceActions({ device }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [showClaim, setShowClaim] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [gymId, setGymId] = useState(device.gym_id || "");
  const [branchId, setBranchId] = useState(device.branch_id || "");
  const [timezone, setTimezone] = useState(device.timezone || "Asia/Kolkata");
  const [hbSeconds, setHbSeconds] = useState(device.expected_heartbeat_seconds || "");

  async function run(fn, okText) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: okText });
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  }

  const canClaim = ["DISCOVERED", "UNCLAIMED"].includes(device.status);
  const canDisable = !["DISABLED"].includes(device.status);

  return (
    <div className="detail-actions-wrap">
      <div className="page-actions detail-actions-row">
        {canClaim && (
          <button
            className="btn btn-primary"
            onClick={() => {
              setShowConfig(false);
              setShowClaim(!showClaim);
            }}
          >
            Assign to Gym
          </button>
        )}
        <button
          className="btn"
          onClick={() => {
            setShowClaim(false);
            setShowConfig(!showConfig);
          }}
        >
          Settings
        </button>
        {canDisable && (
          <button
            className="btn btn-danger"
            disabled={busy}
            onClick={() =>
              run(
                () => apiAction(`/api/gateway/api/v1/devices/${device.id}/disable`),
                "Device disabled."
              )
            }
          >
            Disable
          </button>
        )}
      </div>

      {msg && (
        <div
          className={`alert ${msg.ok ? "alert-ok" : "alert-error"}`}
          style={{ marginTop: 10, marginBottom: 0 }}
        >
          {msg.text}
        </div>
      )}

      {showClaim && (
        <div className="card" style={{ marginTop: 10 }}>
          <div className="card-head">
            <h2 className="card-title">Assign to Gym</h2>
          </div>
          <div className="card-body">
            <div className="form-row">
              <label>Gym ID</label>
              <input
                className="input mono"
                value={gymId}
                onChange={(e) => setGymId(e.target.value)}
                placeholder="Gym UUID"
              />
            </div>
            <div className="form-row">
              <label>Branch ID (optional)</label>
              <input
                className="input mono"
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                placeholder="Branch UUID"
              />
            </div>
            <div className="form-actions">
              <button
                className="btn btn-primary"
                disabled={busy || !gymId}
                onClick={() =>
                  run(async () => {
                    await apiAction(`/api/gateway/api/v1/devices/claim`, {
                      body: {
                        device_id: device.id,
                        gym_id: gymId,
                        branch_id: branchId || null,
                      },
                    });
                    setShowClaim(false);
                  }, "Device assigned to gym.")
                }
              >
                {busy ? "Assigning…" : "Save"}
              </button>
              <button className="btn" onClick={() => setShowClaim(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {showConfig && (
        <div className="card" style={{ marginTop: 10 }}>
          <div className="card-head">
            <h2 className="card-title">Device Settings</h2>
          </div>
          <div className="card-body">
            <div className="form-row">
              <label>Timezone</label>
              <input
                className="input"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                placeholder="Asia/Kolkata"
              />
            </div>
            <div className="form-row">
              <label>Ping Interval (seconds)</label>
              <input
                className="input"
                type="number"
                min={30}
                value={hbSeconds}
                onChange={(e) => setHbSeconds(e.target.value)}
                placeholder="300"
              />
            </div>
            <div className="form-actions">
              <button
                className="btn btn-primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const body = { timezone };
                    if (hbSeconds) body.expected_heartbeat_seconds = Number(hbSeconds);
                    await apiAction(`/api/gateway/api/v1/devices/${device.id}/config`, {
                      method: "PATCH",
                      body,
                    });
                    setShowConfig(false);
                  }, "Settings saved.")
                }
              >
                {busy ? "Saving…" : "Save"}
              </button>
              <button className="btn" onClick={() => setShowConfig(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
