// Time helpers. Device punches arrive in the device's LOCAL time; we convert to
// UTC using the device timezone. We never trust the device clock for "now".

/** Convert a device-local wall-clock string + IANA timezone to a UTC Date. */
export function deviceLocalToUtc(local, timezone = "Asia/Kolkata") {
  // local: "YYYY-MM-DD HH:mm:ss" or ISO without zone.
  const m = String(local)
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  const utcGuess = Date.UTC(y, mo - 1, d, h, mi, s);
  // Determine offset of the target zone at that instant.
  const offset = tzOffsetMs(new Date(utcGuess), timezone);
  const utc = utcGuess - offset;
  const date = new Date(utc);
  return Number.isNaN(date.getTime()) ? null : date;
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
