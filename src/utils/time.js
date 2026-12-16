// Time helpers. Device punches arrive in the device's LOCAL time; we convert to
// UTC using the device timezone. We never trust the device clock for "now".

/** Convert a device-local wall-clock string + IANA timezone to a UTC Date. */
export function deviceLocalToUtc(local, timezone = "Asia/Kolkata") {
  // local: "YYYY-MM-DD HH:mm:ss" (or "/" separator / single-digit fields) or ISO without zone.
  const m = String(local)
    .trim()
    .match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{1,2}):(\d{1,2})/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const utcGuess = Date.UTC(y, mo - 1, d, h, mi, s);
  // Determine offset of the target zone at that instant.
  const offset = tzOffsetMs(new Date(utcGuess), timezone);
  const utc = utcGuess - offset;
  const date = new Date(utc);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Decode ZKTeco PULL protocol Time_second integer (packed seconds since 2000-01-01)
 * or formatted date string into a local timestamp string "YYYY-MM-DD HH:mm:ss".
 */
export function formatZkTimeSecond(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (!/^\d+$/.test(s)) return s;
  if (s.length === 14) return s;
  const t = Number(s);
  if (!Number.isFinite(t) || t < 0) return "";
  const sec = t % 60;
  let rem = Math.floor(t / 60);
  const min = rem % 60;
  rem = Math.floor(rem / 60);
  const hour = rem % 24;
  rem = Math.floor(rem / 24);
  const day = (rem % 31) + 1;
  rem = Math.floor(rem / 31);
  const mon = (rem % 12) + 1;
  const year = 2000 + Math.floor(rem / 12);
  const pad = (n) => String(n).padStart(2, "0");
  return `${year}-${pad(mon)}-${pad(day)} ${pad(hour)}:${pad(min)}:${pad(sec)}`;
}

/** Offset (ms) of an IANA zone at a given instant, via Intl. */
function tzOffsetMs(date, timezone) {
  try {
    const dtf = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const parts = dtf.formatToParts(date).reduce((acc, p) => {
      if (p.type !== "literal") acc[p.type] = p.value;
      return acc;
    }, {});
    const asUTC = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour) % 24,
      Number(parts.minute),
      Number(parts.second)
    );
    return asUTC - date.getTime();
  } catch {
    return 0;
  }
}

export function nowIso() {
  return new Date().toISOString();
}

/** Format an instant as "YYYY-MM-DD HH:mm:ss" in an IANA timezone. */
export function formatInTz(date = new Date(), timezone = "Asia/Kolkata") {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(date);
    const get = (t) => parts.find((p) => p.type === t)?.value || "00";
    const hour = get("hour") === "24" ? "00" : get("hour");
    return `${get("year")}-${get("month")}-${get("day")} ${hour}:${get("minute")}:${get("second")}`;
  } catch {
    return date.toISOString().slice(0, 19).replace("T", " ");
  }
}

/** Parse a ZKTeco-style packed time "YYYYMMDDHHmmss". */
export function parsePackedTime(packed) {
  if (!/^\d{14}$/.test(String(packed))) return null;
  const s = String(packed);
  return new Date(
    Date.UTC(
      Number(s.slice(0, 4)),
      Number(s.slice(4, 6)) - 1,
      Number(s.slice(6, 8)),
      Number(s.slice(8, 10)),
      Number(s.slice(10, 12)),
      Number(s.slice(12, 14))
    )
  );
}
