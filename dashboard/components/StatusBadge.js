const STATUS_META = {
  DISCOVERED: { label: "Needs setup", tone: "info" },
  UNCLAIMED: { label: "Needs setup", tone: "warn" },
  CLAIMED: { label: "Ready", tone: "info" },
  ACTIVE: { label: "Online", tone: "ok", pulse: true },
  OFFLINE: { label: "Offline", tone: "bad" },
  DISABLED: { label: "Disabled", tone: "muted" },
  ERROR: { label: "Error", tone: "bad" },
  QUEUED: { label: "Queued", tone: "info" },
  SENT: { label: "Sent", tone: "info" },
  ACKNOWLEDGED: { label: "Received", tone: "info" },
  COMPLETED: { label: "Done", tone: "ok" },
  FAILED: { label: "Failed", tone: "bad" },
  EXPIRED: { label: "Expired", tone: "muted" },
  matched: { label: "Matched", tone: "ok" },
  unmatched: { label: "Unmapped", tone: "warn" },
  invalid: { label: "Invalid", tone: "bad" },
  pending: { label: "Pending", tone: "warn" },
  delivered: { label: "Synced", tone: "ok" },
  open: { label: "Open", tone: "bad" },
  resolved: { label: "Resolved", tone: "ok" },
  info: { label: "Info", tone: "info" },
  warning: { label: "Warning", tone: "warn" },
  critical: { label: "Critical", tone: "bad" },
  ok: { label: "OK", tone: "ok" },
};

export default function StatusBadge({ status }) {
  const meta = STATUS_META[status] || { label: status || "—", tone: "muted" };
  return (
    <span className={`badge tone-${meta.tone}`}>
      <span className={`status-dot${meta.pulse ? " pulse" : ""}`} />
      {meta.label}
    </span>
  );
}
