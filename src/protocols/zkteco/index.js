// ZKTeco / eSSL ADMS "PUSH" protocol adapter.
//
// Implemented from the widely-documented ADMS PUSH behaviours:
//   * Registration : GET  /iclock/cdata?SN=..&options=all&push=1   -> "OK"
//   * Attendance   : POST /iclock/cdata?SN=..&table=attlog         -> "OK: n"
//   * Oper log     : POST /iclock/cdata?SN=..&table=operlog        -> "OK: n"
//   * Poll         : GET  /iclock/getrequest?SN=..&INFO=..         -> "OK" | cmds
//   * Cmd results  : POST /iclock/devicecmd (form/tab)             -> "OK"
//
// The attlog line format is:  pin \t time(YYYYMMDDHHmmss) \t status \t verify [ \t workcode ]
// Command push byte-format (C: / devicecmd) is marked verify:"device" and must be
// confirmed against real firmware before production use.
import { BaseAdapter } from "../base/index.js";
import { deviceLocalToUtc, parsePackedTime } from "../../utils/time.js";

function parseDeviceTimestamp(raw) {
  return parsePackedTime(raw) || deviceLocalToUtc(raw, "UTC");
}

function firmwareFromInfo(info) {
  if (!info || /^all$/i.test(String(info).trim())) return null;
  const first = String(info).split(",")[0]?.trim();
  return first || null;
}

function normalizeCommandId(raw) {
  const s = String(raw || "").trim();
  if (/^[0-9a-f]{32}$/i.test(s)) {
    return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`.toLowerCase();
  }
  return s;
}

function parseKvTokens(str) {
  const out = {};
  for (const part of String(str).split("\t")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return out;
}

const VERIFY_METHODS = {
  0: "password",
  1: "fingerprint",
  2: "card",
  3: "palm",
  4: "fingerprint_password",
  5: "card_password",
  15: "face",
  16: "face_card",
  17: "face_password",
  20: "face",
  21: "face",
  22: "face",
  23: "face",
};

export class ZKTecoAdapter extends BaseAdapter {
  constructor() {
    super({
      manufacturer: "ZKTeco",
      models: ["MB20", "MB460", "iFace", "SpeedFace", "eSSL (compatible)"],
      firmware: [],
      protocol: "ADMS",
      protocolVersion: "PUSH-1.0",
      endpoints: ["/iclock/cdata", "/iclock/getrequest", "/iclock/devicecmd", "/iclock/registry"],
      capabilities: {
        setTime: true, // verify:"device"
        readInfo: true,
        syncUsers: true, // verify:"device"
        deleteUser: true, // verify:"device"
        disableUser: true, // verify:"device"
        enrollFingerprint: false,
        enrollFace: false,
      },
    });
  }

  matches(req) {
    const url = req.url || "";
    return url.startsWith("/iclock/");
  }

  parseHandshake(ctx) {
    const q = ctx.query || {};
    const serial = q.SN || q.sn || null;
    if (!serial) return null;
    // options=all&push=1 ; some firmware sends top-level &ver=..&mfr=..&model=..
    const opts = String(q.options || "");
    const verMatch = opts.match(/ver=([^&]+)/i) || (q.ver ? [null, q.ver] : null);
    const mfrMatch = opts.match(/mfr=([^&]+)/i) || (q.mfr ? [null, q.mfr] : null);
    const infoFirmware = firmwareFromInfo(q.INFO || q.info);
    return {
      serial: String(serial).trim(),
      manufacturer: mfrMatch ? mfrMatch[1] : "ZKTeco",
      model: q.model || null,
      firmware: verMatch ? verMatch[1] : q.ver || infoFirmware || null,
      protocol: "ADMS",
      protocolVersion: q.pushver ? `PUSH-${String(q.pushver).trim()}` : "PUSH-1.0",
      deviceName: q.name || null,
      raw: { query: q },
    };
  }

  parseAttendance(ctx) {
    const q = ctx.query || {};
    const table = String(q.table || "").toLowerCase();
    const body = ctx.body || "";
    const punches = [];
    if (table !== "attlog" && table !== "operlog") {
      // Unknown table: capture nothing sensitive, return empty.
      return punches;
    }
    const lines = String(body).split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      const cols = line.split("\t");
      if (cols.length < 2) continue;
      const deviceUserId = (cols[0] || "").trim();
      const timeRaw = (cols[1] || "").trim();
      const status = cols[2] ? cols[2].trim() : "";
      const verify = cols[3] ? cols[3].trim() : "";
      const workcode = cols[4] ? cols[4].trim() : "";
      const packed = parseDeviceTimestamp(timeRaw);
      if (!deviceUserId || !packed) continue;
      punches.push({
        deviceUserId,
        timeRaw,
        // Packed time is device-local wall clock; conversion happens in the
        // attendance service using the device timezone.
        punchedAtLocal: packed,
        verifyMethod: VERIFY_METHODS[verify] || (verify !== "" ? `code_${verify}` : "unknown"),
        verifyCode: verify,
        status,
        workcode,
        sourceTable: table,
      });
    }
    return punches;
  }

  attendanceAck(count) {
    return `OK: ${count}`;
  }

  handshakeAck(ctx) {
    const q = ctx?.query || {};
    const serial = q.SN || q.sn || ctx?.serial;
    const isOptions = String(q.options || "").toLowerCase() === "all";
    const isPush2 = Boolean(q.pushver) || /\.aspx$/i.test(String(ctx?.endpoint || ""));
    if (serial && isOptions && isPush2) {
      return [
        `GET OPTION FROM: ${String(serial).trim()}`,
        "ATTLOGStamp=0",
        "OPERLOGStamp=0",
        "ATTPHOTOStamp=0",
        "Stamp=0",
        "OpStamp=0",
        "PhotoStamp=0",
        "ErrorDelay=30",
        "Delay=10",
        "TransTimes=00:00;14:05",
        "TransInterval=1",
        "TransFlag=111111111111",
        "Realtime=1",
        "Encrypt=0",
        "ServerVer=3.0.1",
        "PushProtVer=2.4.1",
        "",
      ].join("\n");
    }
    return "OK";
  }

  parseOperlogUsers(ctx) {
    const table = String(ctx?.query?.table || "").toLowerCase();
    if (table !== "operlog") return [];
    const users = [];
    for (const rawLine of String(ctx?.body || "").split(/\r?\n/)) {
      const line = rawLine.trim();
      const m = line.match(/^(?:DATA\s+)?USER(?:INFO)?\s+(.+)$/i);
      if (!m) continue;
      const kv = parseKvTokens(m[1]);
      const pin = kv.PIN || kv.pin || "";
      if (!pin) continue;
      const hasPassword = Boolean(kv.Passwd || kv.passwd);
      const rawMeta = { ...kv };
      delete rawMeta.Passwd;
      delete rawMeta.passwd;
      users.push({
        deviceUserId: pin,
        name: kv.Name || kv.name || null,
        privilege: kv.Pri ?? kv.pri ?? null,
        card: kv.Card || kv.card || null,
        groupId: kv.Grp || kv.grp || null,
        hasPassword,
        rawMeta,
      });
    }
    return users;
  }

  parseInfo(rawInfo) {
    if (!rawInfo || /^all$/i.test(String(rawInfo).trim())) return null;
    const parts = String(rawInfo).split(",").map((s) => s.trim());
    if (!parts[0]) return null;
    const toInt = (v) => (v !== undefined && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : null);
    return {
      firmware: parts[0],
      userCount: toInt(parts[1]),
      fpCount: toInt(parts[2]),
      attlogCount: toInt(parts[3]),
      lanIp: parts[4] || null,
    };
  }

  // Command push is firmware-specific. We return the documented tab/C: shape but
  // flag it for real-device verification.
  buildCommandResponse(_device, commands) {
    if (!commands || !commands.length) return "OK";
    // Strip hyphens so 32-char UUID fits inside 35-char ADMS firmware CmdID buffers.
    return commands
      .map((c) => `C:${String(c.id).replace(/-/g, "")}:${this.serializeCommand(c.command_type, c.command_payload)}`)
      .join("\r\n");
  }

  serializeCommand(type, payload = {}) {
    switch (type) {
      case "read_info":
        return "INFO";
      case "check":
        return "CHECK";
      case "pull_attendance": {
        const start = payload.startTime || "2020-01-01 00:00:00";
        const end = payload.endTime || "2035-12-31 23:59:59";
        return `DATA QUERY ATTLOG StartTime=${start}\tEndTime=${end}`;
      }
      case "pull_users":
        return "DATA QUERY USERINFO";
      case "reboot":
        return "REBOOT";
      case "set_time":
        return "INFO"; // verify:"device"
      case "sync_users":
        return payload.deviceUserId
          ? `DATA UPDATE USERINFO PIN=${payload.deviceUserId}\tName=${payload.name || ""}\tPri=${payload.privilege ?? 0}\tPasswd=\tCard=${payload.card || ""}\tGrp=${payload.groupId || 1}`
          : "DATA QUERY USERINFO";
      case "delete_user":
        return `DATA DELETE USERINFO PIN=${payload.deviceUserId || ""}`;
      case "disable_user":
        return `DISABLEUSER:${payload.deviceUserId || ""}`;
      default:
        return String(type).toUpperCase();
    }
  }

  parseCommandResult(ctx) {
    // devicecmd upload: form or tab separated id/result/cmd.
    const out = [];
    const body = String(ctx.body || "");
    const q = ctx.query || {};
    if (q.id) {
      out.push({ id: normalizeCommandId(q.id), result: q.result || "", cmd: q.cmd || "" });
      return out;
    }
    for (const line of body.split(/\r?\n/)) {
      if (!line.trim()) continue;
      if (!line.includes("\t") && line.includes("=")) {
        const kv = Object.fromEntries(new URLSearchParams(line.trim()));
        const id = normalizeCommandId(kv.ID || kv.id || "");
        if (id) out.push({ id, result: (kv.Return ?? kv.result ?? "").trim(), cmd: (kv.CMD || kv.cmd || "").trim() });
        continue;
      }
      const cols = line.split("\t");
      if (cols.length >= 2) out.push({ id: normalizeCommandId(cols[0]), result: cols[1].trim(), cmd: "" });
    }
    return out;
  }
}
