"use client";

import { useEffect, useState, useCallback } from "react";
import { usePathname, useRouter } from "next/navigation";

const PAGE_LABELS = {
  "": "Overview",
  devices: "Devices",
  attendance: "Attendance",
  alerts: "Alerts",
};

export default function Topbar({ onMenuOpen }) {
  const pathname = usePathname();
  const router = useRouter();

  const [healthy, setHealthy] = useState(null);
  const [openPalette, setOpenPalette] = useState(false);
  const [query, setQuery] = useState("");
  const [devices, setDevices] = useState([]);
  const [loadingDevices, setLoadingDevices] = useState(false);

  const checkHealth = useCallback(async () => {
    try {
      const res = await fetch("/api/gateway/health/ready", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      setHealthy(res.ok && data?.status === "ready");
    } catch {
      setHealthy(false);
    }
  }, []);

  useEffect(() => {
    checkHealth();
    const id = setInterval(checkHealth, 20000);
    return () => clearInterval(id);
  }, [checkHealth]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpenPalette((v) => !v);
      } else if (e.key === "Escape") {
        setOpenPalette(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!openPalette) return;
    setLoadingDevices(true);
    fetch("/api/gateway/api/v1/devices?limit=100", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setDevices(d?.devices || []))
      .catch(() => setDevices([]))
      .finally(() => setLoadingDevices(false));
  }, [openPalette]);

  const firstSeg = pathname.split("/").filter(Boolean)[0] || "";
  const sectionName = PAGE_LABELS[firstSeg] || "Devices";

  const filtered = devices.filter((d) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      d.serial_number?.toLowerCase().includes(q) ||
      d.device_name?.toLowerCase().includes(q) ||
      d.manufacturer?.toLowerCase().includes(q) ||
      d.model?.toLowerCase().includes(q)
    );
  });

  return (
    <>
      <header className="topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="menu-btn"
            onClick={onMenuOpen}
            aria-label="Open menu"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>

          <span className="topbar-title">{sectionName}</span>
        </div>

        <div className="topbar-right">
          <button
            type="button"
            className="search-trigger"
            onClick={() => setOpenPalette(true)}
            title="Search devices (Ctrl/Cmd + K)"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <span className="search-label">Search devices…</span>
            <span className="kbd search-kbd">⌘K</span>
          </button>

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              checkHealth();
              router.refresh();
            }}
            title="Refresh"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="23 4 23 10 17 10" />
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
            </svg>
            <span className="sync-label">Refresh</span>
          </button>

          <span className={`health-pill ${healthy === true ? "ok" : healthy === false ? "bad" : ""}`}>
            <span className={`status-dot${healthy === true ? " pulse" : ""}`} />
            <span>{healthy === true ? "Online" : healthy === false ? "Offline" : "Checking"}</span>
          </span>
        </div>
      </header>

      {openPalette && (
        <div
          className="modal-backdrop"
          onClick={() => setOpenPalette(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Search devices"
        >
          <div className="palette" onClick={(e) => e.stopPropagation()}>
            <div className="palette-head">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="dim">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                autoFocus
                className="palette-input"
                placeholder="Search by name, serial, or model…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <span className="kbd">ESC</span>
            </div>
            <div className="palette-list">
              {loadingDevices ? (
                <div className="loading" style={{ padding: 20 }}>
                  <span className="spinner" /> Loading devices…
                </div>
              ) : filtered.length === 0 ? (
                <div className="empty" style={{ padding: 20 }}>
                  No devices found.
                </div>
              ) : (
                filtered.slice(0, 12).map((d) => (
                  <div
                    key={d.id}
                    className="palette-item"
                    onClick={() => {
                      setOpenPalette(false);
                      setQuery("");
                      router.push(`/devices/${d.id}`);
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <span className="mono" style={{ fontWeight: 600 }}>
                        {d.device_name || d.serial_number}
                      </span>
                      <span className="dim" style={{ marginLeft: 8, fontSize: 12 }}>
                        {d.device_name ? `${d.serial_number} · ` : ""}
                        {d.manufacturer || ""}
                        {d.model ? ` ${d.model}` : ""}
                      </span>
                    </div>
                    <span className={`badge tone-${d.status === "ACTIVE" ? "ok" : d.status === "OFFLINE" || d.status === "ERROR" ? "bad" : "info"}`}>
                      {d.status === "ACTIVE" ? "Online" : d.status === "DISCOVERED" || d.status === "UNCLAIMED" ? "Needs setup" : d.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
