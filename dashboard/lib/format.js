export function formatDateTime(iso, timeZone = "Asia/Kolkata") {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: timeZone || "Asia/Kolkata",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString("en-IN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }
}

export function formatShortTime(iso, timeZone = "Asia/Kolkata") {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: timeZone || "Asia/Kolkata",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString("en-IN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
}

export function looksEncryptedName(name, rawName) {
  const n = String(name || "").trim();
  if (!n || n.length < 16 || n.length % 4 !== 0) return false;
  if (rawName && rawName !== n) return false;
  return (
    /^[A-Za-z0-9+/]+={1,2}$/.test(n) ||
    (n.length >= 24 && /^[A-Za-z0-9+/]+$/.test(n) && /[+/]/.test(n))
  );
}

export function cleanDeviceName(name, rawName) {
  const n = String(name || "").trim();
  if (!n) return null;
  if (looksEncryptedName(n, rawName)) return null;
  return n;
}

export function displayAttendanceName(row, fallback = "—") {
  if (row?.linked_member_name) return row.linked_member_name;
  const cleaned =
    cleanDeviceName(row?.device_user_name, row?.device_user_raw_name) ||
    cleanDeviceName(row?.member_name, row?.device_user_raw_name);
  return cleaned || fallback;
}
