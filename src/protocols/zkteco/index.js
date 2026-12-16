// ZKTeco / eSSL ADMS "PUSH" protocol adapter.
//
// Supports ADMS PUSH-1.0 through PUSH-2.4.x / 3.x:
//   * Registration / Handshake : GET  /iclock/cdata[.aspx]?SN=..&options=all
//   * Registry                 : POST /iclock/registry[.aspx]?SN=..
//   * Push options             : POST /iclock/push[.aspx]?SN=..
//   * Attendance               : POST /iclock/cdata[.aspx]?SN=..&table=attlog|rtlog
//   * Attendance (alt)         : POST /iclock/edata[.aspx]?SN=..&table=ATTLOG&Stamp=..
//   * Oper/User/Bio/Options    : POST /iclock/cdata[.aspx]?SN=..&table=operlog|user|biodata|userpic|attphoto|options|tabledata
//   * Query responses          : POST /iclock/querydata[.aspx]?SN=..
//   * Command poll             : GET  /iclock/getrequest[.aspx]?SN=..&INFO=..
//   * Command results          : POST /iclock/devicecmd[.aspx]?SN=..
//   * Realtime / time sync     : GET  /iclock/rtdata[.aspx]?SN=..&type=time
import { BaseAdapter } from "../base/index.js";
import { deviceLocalToUtc, formatInTz, formatZkTimeSecond, parsePackedTime } from "../../utils/time.js";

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
  // Short CmdID (≤16 hex) is a prefix of the hyphenless UUID — callers match via prefix.
  return s.toLowerCase();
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

function pickCi(obj, keys) {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== "") return obj[k];
  }
  const lowerMap = new Map(Object.entries(obj).map(([k, v]) => [k.toLowerCase(), v]));
  for (const k of keys) {
    const v = lowerMap.get(k.toLowerCase());
    if (v !== undefined && v !== "") return v;
  }
  return "";
}

function isPrintableText(str) {
  if (!str) return false;
  // Reject control characters (except space/tab) and replacement chars.
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code === 0xfffd || (code < 0x20 && code !== 0x09) || code === 0x7f) return false;
  }
  return /[\p{L}\p{N}]/u.test(str);
}

/**
 * Some ZKTeco firmwares send plain names, while others send UTF-8/UTF-16LE base64
 * or encrypted base64 blobs. Decode base64 when it unambiguously yields clean
 * printable text; drop encrypted binary blobs from `name` (while keeping `rawName`)
 * so ciphertext never shows up as a member name.
 */
export function decodeDeviceName(raw) {
  if (raw === undefined || raw === null) return { name: null, rawName: null };
  const s = String(raw).trim();
  if (!s) return { name: null, rawName: null };
  const looksBase64 =
    s.length >= 8 &&
    s.length % 4 === 0 &&
    (/^[A-Za-z0-9+/]+={1,2}$/.test(s) || (s.length >= 24 && /^[A-Za-z0-9+/]+$/.test(s) && /[+/]/.test(s)));
  if (looksBase64) {
    try {
      const buf = Buffer.from(s, "base64");
      if (buf.length > 0 && buf.toString("base64") === s) {
        const utf8 = buf.toString("utf8").replace(/\0+$/, "");
        if (isPrintableText(utf8) && Buffer.from(utf8, "utf8").equals(buf)) {
          return { name: utf8, rawName: s };
        }
        // Only decode UTF-16LE when it is clearly ASCII-padded (every high byte 0x00).
        if (buf.length >= 4 && buf.length % 2 === 0 && [...buf].every((b, idx) => idx % 2 === 0 || b === 0)) {
          const utf16 = buf.toString("utf16le").replace(/\0+$/, "");
          if (isPrintableText(utf16)) {
            return { name: utf16, rawName: s };
          }
        }
        // Non-printable base64 >= 12 bytes (e.g. 16-byte AES block ciphertext) is not a readable name.
        if (buf.length >= 12) {
          return { name: null, rawName: s };
        }
      }
    } catch {
      /* keep raw */
    }
  }
  return { name: s, rawName: s };
}

const VERIFY_METHODS = {
  0: "password",
  1: "fingerprint",
  2: "card",
  3: "palm",
  4: "fingerprint_password",
  5: "card_password",
  6: "card_fingerprint",
  7: "card_fingerprint_password",
  8: "fingerprint_palm",
  9: "other",
  10: "password_palm",
  11: "face",
  12: "card_fingerprint_password",
  13: "pin_fingerprint_password",
  14: "fingerprint_card",
  15: "face",
  16: "face_card",
  17: "face_password",
  18: "face_fingerprint",
  19: "palm",
  20: "face",
  21: "face",
  22: "face",
  23: "face",
  24: "face",
  25: "palm",
};

const PUNCH_STATES = {
  0: "check_in",
  1: "check_out",
  2: "break_out",
  3: "break_in",
  4: "overtime_in",
  5: "overtime_out",
  255: "unknown",
};

const OPLOG_NAMES = {
  0: "power_on",
  1: "power_off",
  2: "verify_fail",
  3: "alarm",
  4: "enter_menu",
  5: "change_settings",
  6: "enroll_fingerprint",
  7: "enroll_password",
  8: "enroll_card",
  9: "delete_user",
  10: "delete_fingerprint",
  11: "delete_password",
  12: "delete_card",
  13: "clear_data",
  14: "create_mf_card",
  15: "enroll_mf_card",
  16: "register_mf_card",
  17: "delete_mf_card",
  18: "clear_admin",
  19: "restore_factory",
  20: "enroll_user",
  21: "modify_user",
  22: "delete_attlog",
  24: "enroll_face",
  25: "delete_face",
  26: "enroll_palm",
  27: "delete_palm",
  30: "enroll_user_pic",
  32: "door_open",
};

const BIODATA_TYPE_MAP = {
  1: "fingerprint",
  2: "face",
  3: "palm",
  4: "iris",
  8: "palm",
  9: "face",
};

function sanitizeQuery(q) {
  const out = {};
  for (const [k, v] of Object.entries(q || {})) {
    if (/pass|secret|token/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}

export class ZKTecoAdapter extends BaseAdapter {
  constructor() {
    super({
      manufacturer: "ZKTeco",
      models: ["MB20", "MB460", "iFace", "SpeedFace", "ZLM60", "eSSL (compatible)"],
      firmware: [],
      protocol: "ADMS",
      protocolVersion: "PUSH-1.0",
      endpoints: [
        "/iclock/cdata",
        "/iclock/getrequest",
        "/iclock/devicecmd",
        "/iclock/registry",
        "/iclock/push",
        "/iclock/querydata",
        "/iclock/edata",
        "/iclock/rtdata",
      ],
      capabilities: {
        setTime: true, // verify:"device"
        readInfo: true,
        syncUsers: true, // verify:"device"
        deleteUser: true, // verify:"device"
        disableUser: true, // verify:"device"
        enableUser: true, // verify:"device"
        enrollFingerprint: false,
        enrollFace: false,
      },
    });
  }

  matches(req) {
    const url = String(req.url || "").toLowerCase();
    return url === "/iclock" || url.startsWith("/iclock/") || url.startsWith("/iclock?");
  }

  parseHandshake(ctx) {
    const q = ctx.query || {};
    const serial = q.SN || q.sn || null;
    if (!serial) return null;
    const serialStr = String(serial).trim();
    const opts = String(q.options || "");
    const verMatch = opts.match(/ver=([^&]+)/i) || (q.ver ? [null, q.ver] : null);
    const mfrMatch = opts.match(/mfr=([^&]+)/i) || (q.mfr ? [null, q.mfr] : null);
    const infoFirmware = firmwareFromInfo(q.INFO || q.info);
    const deviceType =
      q.DeviceType && !/^(?:att|acc)$/i.test(String(q.DeviceType).trim()) ? q.DeviceType : null;
    const inferredMfr = mfrMatch
      ? mfrMatch[1]
      : /^(?:EUF|ESSL)/i.test(serialStr)
      ? "eSSL"
      : "ZKTeco";
    return {
      serial: serialStr,
      manufacturer: inferredMfr,
      model: q.model || q.Model || deviceType || null,
      firmware: verMatch ? verMatch[1] : q.ver || q.FirmVer || infoFirmware || null,
      protocol: "ADMS",
      protocolVersion: q.pushver ? `PUSH-${String(q.pushver).trim()}` : "PUSH-1.0",
      deviceName: q.name || q.DeviceName || q["~DeviceName"] || null,
      raw: { query: sanitizeQuery(q) },
    };
  }

  parseAttendance(ctx) {
    const q = ctx.query || {};
    const table = String(q.table || q.tablename || q.type || "").toLowerCase();
    const endpoint = String(ctx.endpoint || "").toLowerCase();
    const isQueryData = endpoint.includes("querydata");
    const isEdata = endpoint.includes("edata");
    const body = ctx.body || "";
    const punches = [];
    const allowedTables = new Set(["attlog", "rtlog", "operlog", "tabledata", "transaction"]);
    if (!isQueryData && !(isEdata && !table) && !allowedTables.has(table)) {
      return punches;
    }

    const lines = String(body).split(/\r?\n/);
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      // Skip non-attendance records when shared tables (operlog/tabledata/querydata) carry mixed records.
      if (/^(?:(?:DATA\s+)?(?:USER(?:INFO)?|FP|FACE|BIODATA|TEMPLATEV\d+|USERPIC|BIOPHOTO|ATTPHOTO)|OPLOG\s)/i.test(trimmed)) {
        continue;
      }
      const line = trimmed.replace(/^(?:DATA\s+)?(?:ATTLOG|RTLOG|TRANSACTION)\s+/i, "");

      // Key-value attendance format (rtlog / tabledata / transaction / querydata):
      // e.g. Pin=101\tVerifyTime=2026-12-10 10:00:00\tStatus=0\tVerify=1\tWorkCode=0
      if (line.includes("=") && /\b(?:pin|userid|verifytime|time|time_second|inoutstatus|inoutstate)\s*=/i.test(line)) {
        const kv = parseKvTokens(line);
        const deviceUserId = pickCi(kv, ["PIN", "Pin", "pin", "UserID"]);
        const rawTimeField = pickCi(kv, ["VerifyTime", "Time", "time", "AttTime", "CheckTime"]);
        const timeSecondRaw = pickCi(kv, ["Time_second", "time_second"]);
        const timeRaw = rawTimeField || formatZkTimeSecond(timeSecondRaw);
        const status = pickCi(kv, ["Status", "InOutStatus", "inoutstatus", "InOutState", "inoutstate", "State"]);
        const verify = pickCi(kv, ["Verify", "VerifyType", "verifytype", "Verified"]);
        const workcode = pickCi(kv, ["WorkCode", "workcode"]);
        const packed = parseDeviceTimestamp(timeRaw);
        if (!deviceUserId || !packed) continue;
        punches.push({
          deviceUserId,
          timeRaw,
          punchedAtLocal: packed,
          verifyMethod: VERIFY_METHODS[verify] || (verify !== "" ? `code_${verify}` : "unknown"),
          verifyCode: verify,
          status,
          punchState: PUNCH_STATES[status] || (status !== "" ? `state_${status}` : null),
          workcode,
          sourceTable: table || (isQueryData ? "querydata" : "attlog"),
          rawMeta: kv,
        });
        continue;
      }

      // Standard positional tab-separated ATTLOG format:
      // PIN \t Time \t Status \t Verify [\t WorkCode [\t Reserved1 [\t Reserved2 ...]]]
      const cols = line.split("\t");
      if (cols.length < 2) continue;
      const deviceUserId = (cols[0] || "").trim();
      const timeRaw = (cols[1] || "").trim();
      const status = cols[2] ? cols[2].trim() : "";
      const verify = cols[3] ? cols[3].trim() : "";
      const workcode = cols[4] ? cols[4].trim() : "";
      const reserved1 = cols[5] ? cols[5].trim() : "";
      const reserved2 = cols[6] ? cols[6].trim() : "";
      const packed = parseDeviceTimestamp(timeRaw);
      if (!deviceUserId || !packed) continue;
      const rawMeta = {};
      if (reserved1 !== "") rawMeta.reserved1 = reserved1;
      if (reserved2 !== "") rawMeta.reserved2 = reserved2;
      if (cols.length > 7) rawMeta.extra = cols.slice(7).map((c) => c.trim());

      punches.push({
        deviceUserId,
        timeRaw,
        punchedAtLocal: packed,
        verifyMethod: VERIFY_METHODS[verify] || (verify !== "" ? `code_${verify}` : "unknown"),
        verifyCode: verify,
        status,
        punchState: PUNCH_STATES[status] || (status !== "" ? `state_${status}` : null),
        workcode,
        sourceTable: table || (isQueryData ? "querydata" : "attlog"),
        rawMeta,
      });
    }
    return punches;
  }

  attendanceAck() {
    // skylinebiz/adms replies plain "OK" — ZLM60 clears its AttLog buffer on
    // any 2xx body; "OK: n" is fine too but plain OK matches the reference.
    return "OK";
  }

  handshakeAck(ctx) {
    const q = ctx?.query || {};
    const serial = q.SN || q.sn || ctx?.serial;
    const endpoint = String(ctx?.endpoint || "").toLowerCase();
    // rtdata.aspx?type=time: device asks for server time (PUSH 2.x).
    if (endpoint.includes("rtdata") && String(q.type || "").toLowerCase() === "time") {
      return formatInTz(new Date(), "Asia/Kolkata");
    }
    // PUSH 3.x / ZAM / modern ADMS registry + push negotiation.
    if (endpoint.includes("/iclock/registry") && serial) {
      const code = ctx?.registryCode || "1234567890";
      return `RegistryCode=${code}\n`;
    }
    if (endpoint.includes("/iclock/push") && serial) {
      const sessionId = ctx?.sessionId || "30BFB04B2C8AE305";
      return [
        "ServerVersion=3.0.1",
        "ServerName=ADMS",
        "PushVersion=2.4.1",
        "ErrorDelay=30",
        "RequestDelay=10",
        "TransTimes=00:00;14:05",
        "TransInterval=1",
        "TransTables=User\tTransaction",
        "Realtime=1",
        `SessionID=${sessionId}`,
        "",
      ].join("\n");
    }
    const isOptions = String(q.options || "").toLowerCase() === "all";
    const isAspx = /\.aspx$/i.test(String(ctx?.endpoint || ""));
    if (serial && isOptions) {
      const isPush24 = /^2\.[4-9]|^[3-9]\./.test(String(q.pushver || "")) || (!q.pushver && isAspx);
      if (isPush24) {
        // Match skylinebiz/adms structure (LF endings, minimal block).
        // ATTLOGStamp/OPERLOGStamp=0 forces a full resend: ZLM60 reports its
        // own stamp as epoch when nothing has been acked, and a high server
        // stamp (9999) can be read as "already have everything" — device then
        // never uploads buffered punches. 0 = "I have nothing, send all".
        return [
          `GET OPTION FROM: ${String(serial).trim()}`,
          "ATTLOGStamp=0",
          "OPERLOGStamp=0",
          "ATTPHOTOStamp=0",
          "ErrorDelay=30",
          "Delay=10",
          "TransTimes=00:00;23:59",
          "TransInterval=1",
          "TransFlag=1111111111",
          "TimeZone=330",
          "Realtime=1",
          "Encrypt=0",
          "ServerVer=2.2.14",
          "PushProtVer=2.4.1",
          "",
        ].join("\n");
      }
      return [
        `GET OPTION FROM: ${String(serial).trim()}`,
        "Stamp=0",
        "OpStamp=0",
        "PhotoStamp=0",
        "ErrorDelay=30",
        "Delay=10",
        "TransTimes=00:00;14:05",
        "TransInterval=1",
        "TransFlag=1111111111",
        "Realtime=1",
        "Encrypt=0",
        "",
      ].join("\n");
    }
    return "OK";
  }

  parseOperlogData(ctx) {
    const q = ctx?.query || {};
    const table = String(q.table || q.tablename || q.type || "").toLowerCase();
    const endpoint = String(ctx?.endpoint || "").toLowerCase();
    const isQueryData = endpoint.includes("querydata");

    const users = [];
    const biometrics = [];
    const operationLogs = [];
    const attPhotos = [];
    const deviceOptions = {};

    const body = String(ctx?.body || "");
    if (!body.trim()) return { users, biometrics, operationLogs, attPhotos, deviceOptions };

    // Dedicated options or registry metadata payload (table=options or /iclock/registry).
    if (table === "options" || endpoint.includes("/iclock/registry")) {
      for (const rawLine of body.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        for (const part of line.split(/[\t,]/)) {
          const eq = part.indexOf("=");
          if (eq <= 0) continue;
          const k = part.slice(0, eq).trim();
          const v = part.slice(eq + 1).trim();
          if (k && !/pass|secret/i.test(k)) deviceOptions[k] = v;
        }
      }
      return { users, biometrics, operationLogs, attPhotos, deviceOptions };
    }

    for (const rawLine of body.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;

      // 1. USER / USERINFO lines (or table=user / tabledata with Pin= & Name=).
      const userMatch = line.match(/^(?:DATA\s+)?USER(?:INFO)?\s+(.+)$/i);
      const isPlainUserTable = (table === "user" || table === "userinfo" || (isQueryData && /pin=/i.test(line) && /name=/i.test(line) && !/tmp=/i.test(line)));
      if (userMatch || isPlainUserTable) {
        const kv = parseKvTokens(userMatch ? userMatch[1] : line);
        const pin = pickCi(kv, ["PIN", "Pin", "pin"]);
        if (!pin) continue;
        const hasPassword = Boolean(pickCi(kv, ["Passwd", "passwd", "Password"]));
        const rawMeta = { ...kv };
        delete rawMeta.Passwd;
        delete rawMeta.passwd;
        delete rawMeta.Password;
        const rawNameVal = pickCi(kv, ["Name", "name"]);
        const { name, rawName } = decodeDeviceName(rawNameVal);
        users.push({
          deviceUserId: pin,
          name,
          rawName,
          privilege: pickCi(kv, ["Pri", "pri", "Privilege"]) || null,
          card: pickCi(kv, ["Card", "card", "MainCard", "ViceCard"]) || null,
          groupId: pickCi(kv, ["Grp", "grp", "Group"]) || null,
          verifyType: pickCi(kv, ["Verify", "VerifyType", "verify"]) || null,
          hasPassword,
          rawMeta,
        });
        continue;
      }

      // 2. FP / FACE / BIODATA / TEMPLATEV10 lines.
      const bioMatch = line.match(/^(?:DATA\s+)?(FP|FACE|BIODATA|TEMPLATEV\d+)\s+(.+)$/i);
      const isPlainBioTable = (table === "biodata" || table === "templatev10") && /tmp=/i.test(line);
      if (bioMatch || isPlainBioTable) {
        const tag = bioMatch ? bioMatch[1].toUpperCase() : "BIODATA";
        const kv = parseKvTokens(bioMatch ? bioMatch[2] : line);
        const pin = pickCi(kv, ["PIN", "Pin", "pin"]);
        if (!pin) continue;
        let biometricType = "other";
        if (tag === "FP" || tag.startsWith("TEMPLATEV")) biometricType = "fingerprint";
        else if (tag === "FACE") biometricType = "face";
        else {
          const tNum = Number(pickCi(kv, ["Type", "type"]));
          biometricType = BIODATA_TYPE_MAP[tNum] || "other";
        }
        const bioIndex = pickCi(kv, ["FID", "Index", "No", "fid", "index", "no"]) || "0";
        const bioNo = pickCi(kv, ["No", "no"]) || null;
        const sizeRaw = pickCi(kv, ["Size", "size"]);
        const tmp = pickCi(kv, ["TMP", "Tmp", "tmp"]) || null;
        const validRaw = pickCi(kv, ["Valid", "valid"]);
        const duressRaw = pickCi(kv, ["Duress", "duress"]);
        const rawMeta = { ...kv };
        delete rawMeta.TMP;
        delete rawMeta.Tmp;
        delete rawMeta.tmp;
        biometrics.push({
          deviceUserId: pin,
          biometricType,
          bioIndex: String(bioIndex),
          bioNo: bioNo ? String(bioNo) : null,
          valid: validRaw === "" ? true : validRaw !== "0",
          duress: duressRaw === "1",
          majorVer: pickCi(kv, ["MajorVer", "majorver"]) || null,
          minorVer: pickCi(kv, ["MinorVer", "minorver"]) || null,
          format: pickCi(kv, ["Format", "format"]) || null,
          sizeBytes: sizeRaw && !Number.isNaN(Number(sizeRaw)) ? Number(sizeRaw) : (tmp ? tmp.length : null),
          templateData: tmp,
          rawMeta,
        });
        continue;
      }

      // 3. USERPIC / BIOPHOTO lines.
      const picMatch = line.match(/^(?:DATA\s+)?(USERPIC|BIOPHOTO)\s+(.+)$/i);
      if (picMatch || ((table === "userpic" || table === "biophoto") && /pin=/i.test(line))) {
        const kv = parseKvTokens(picMatch ? picMatch[2] : line);
        const pin = pickCi(kv, ["PIN", "Pin", "pin"]);
        if (!pin) continue;
        const content = pickCi(kv, ["Content", "Photo", "PhotoData", "Tmp", "TMP"]) || null;
        const sizeRaw = pickCi(kv, ["Size", "size"]);
        const rawMeta = { ...kv };
        delete rawMeta.Content;
        delete rawMeta.Photo;
        delete rawMeta.PhotoData;
        biometrics.push({
          deviceUserId: pin,
          biometricType: "photo",
          bioIndex: pickCi(kv, ["Type", "Index", "No"]) || "0",
          bioNo: null,
          valid: true,
          duress: false,
          majorVer: null,
          minorVer: null,
          format: pickCi(kv, ["Format", "FileName"]) || null,
          sizeBytes: sizeRaw && !Number.isNaN(Number(sizeRaw)) ? Number(sizeRaw) : (content ? content.length : null),
          templateData: content,
          rawMeta,
        });
        continue;
      }

      // 4. OPLOG lines: OPLOG <OpType>\t<OpWho>\t<OpTime>\t<Value1>\t<Value2>\t<Value3>\t<Reserved>
      const opMatch = line.match(/^OPLOG\s+(.+)$/i);
      if (opMatch) {
        const cols = opMatch[1].split("\t");
        const opType = (cols[0] || "").trim();
        const opWho = (cols[1] || "0").trim() || "0";
        const timeRaw = (cols[2] || "").trim();
        const value1 = (cols[3] || "0").trim() || "0";
        const value2 = (cols[4] || "0").trim() || "0";
        const value3 = (cols[5] || "0").trim() || "0";
        const reserved = (cols[6] || "").trim();
        if (!opType) continue;
        operationLogs.push({
          opType,
          opName: OPLOG_NAMES[Number(opType)] || `op_${opType}`,
          opWho,
          timeRaw,
          occurredAtLocal: timeRaw ? parseDeviceTimestamp(timeRaw) : null,
          value1,
          value2,
          value3,
          rawMeta: reserved ? { reserved } : {},
        });
        continue;
      }

      // 5. ATTPHOTO lines (attendance snapshots).
      const attPhotoMatch = line.match(/^(?:DATA\s+)?ATTPHOTO\s+(.+)$/i);
      if (attPhotoMatch || table === "attphoto") {
        const kv = parseKvTokens(attPhotoMatch ? attPhotoMatch[1] : line);
        const fileName = pickCi(kv, ["FileName", "PIN", "Pin"]) || null;
        const content = pickCi(kv, ["Photo", "Content", "PhotoData"]) || null;
        const sizeRaw = pickCi(kv, ["Size", "size"]);
        if (fileName || content) {
          const pinFromFile = fileName && /^(\d+)-/.test(fileName) ? fileName.split("-")[0] : null;
          const rawMeta = { ...kv };
          delete rawMeta.Photo;
          delete rawMeta.Content;
          delete rawMeta.PhotoData;
          attPhotos.push({
            deviceUserId: pickCi(kv, ["PIN", "Pin"]) || pinFromFile || null,
            fileName,
            sizeBytes: sizeRaw && !Number.isNaN(Number(sizeRaw)) ? Number(sizeRaw) : (content ? content.length : null),
            photoData: content,
            timeRaw: pickCi(kv, ["Time", "VerifyTime"]) || null,
            rawMeta,
          });
        }
      }
    }

    return { users, biometrics, operationLogs, attPhotos, deviceOptions };
  }

  parseOperlogUsers(ctx) {
    return this.parseOperlogData(ctx).users;
  }

  parseInfo(rawInfo) {
    if (!rawInfo || /^all$/i.test(String(rawInfo).trim())) return null;
    const parts = String(rawInfo).split(",").map((s) => s.trim());
    if (!parts[0]) return null;
    const toInt = (v) => (v !== undefined && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : null);
    const info = {
      firmware: parts[0],
      userCount: toInt(parts[1]),
      fpCount: toInt(parts[2]),
      attlogCount: toInt(parts[3]),
      lanIp: parts[4] || null,
    };
    if (parts.length > 5) info.fpAlgVer = parts[5] || null;
    if (parts.length > 6) info.faceAlgVer = parts[6] || null;
    if (parts.length > 7) info.faceImgSupport = toInt(parts[7]);
    if (parts.length > 8) info.faceCount = toInt(parts[8]);
    if (parts.length > 9) info.devFunFlag = toInt(parts[9]);
    if (parts.length > 10) info.rawExtra = parts.slice(10);
    return info;
  }

  buildCommandResponse(_device, commands) {
    if (!commands || !commands.length) return "OK";
    // skylinebiz/adms sends full IDs joined with \n + trailing \n. Truncated
    // 16-hex IDs still ack fine, but full hyphenless UUID (32 hex) is within
    // the 35-char ADMS CmdID buffer and matches resolveId's 32-hex path.
    return (
      commands
        .map((c) => {
          const cmdId = String(c.id).replace(/-/g, "");
          return `C:${cmdId}:${this.serializeCommand(c.command_type, c.command_payload)}`;
        })
        .join("\n") + "\n"
    );
  }

  serializeCommand(type, payload = {}) {
    switch (type) {
      case "raw":
        // Diagnostic: exact wire string from the admin tool / API.
        return String(payload.command ?? payload.cmd ?? payload.raw ?? "");
      case "read_info":
        return "INFO";
      case "pull_options":
        if (payload.keys) return `GET OPTIONS ${payload.keys}`;
        if (payload.key) return `GET OPTION FROM ${payload.key}`;
        return "GET OPTION";
      case "reset_stamps":
        if (payload.option) return `SET OPTION ${payload.option}`;
        // 0/epoch = "server has nothing" — device re-sends every row newer
        // than epoch, i.e. its whole buffer (deduped by source_event_id).
        // Never send 9999 here: firmware reads it as a far-future date /
        // huge counter, treats everything as already delivered, and then
        // stops pushing ATTLOG entirely.
        if (payload.table === "attlog") return "SET OPTION ATTLOGStamp=0";
        if (payload.table === "operlog") return "SET OPTION OPERLOGStamp=0";
        return "SET OPTION Stamp=0";
      case "clear_logs":
        // Wipe device attendance buffer so the next punch must be pushed fresh.
        if (payload.table === "attlog") return "CLEAR LOG ATTLOG";
        return "CLEAR LOG";
      case "pull_logs":
        return "LOG";
      case "check":
        return "CHECK";
      case "pull_attendance": {
        if (payload.mode === "tabledata") {
          return "DATA QUERY tablename=attlog,fielddesc=*,filter=*";
        }
        // ZLM60 accepts bare "DATA QUERY ATTLOG" (Return=0) but never uploads —
        // StartTime/EndTime are mandatory on this firmware. Always send a range.
        const start = payload.startTime || "1970-01-01 00:00:00";
        const end = payload.endTime || "2035-12-31 23:59:59";
        // Official ZK wire format: space after ATTLOG, tab between StartTime and EndTime
        // (payload.space can use space for legacy eSSL variants during diagnostics).
        const sep = payload.space ? " " : "\t";
        return `DATA QUERY ATTLOG StartTime=${start}${sep}EndTime=${end}`;
      }
      case "pull_users":
        return payload.mode === "tabledata"
          ? "DATA QUERY tablename=user,fielddesc=*,filter=*"
          : "DATA QUERY USERINFO";
      case "pull_biodata":
        return "DATA QUERY tablename=biodata,fielddesc=*,filter=*";
      case "pull_userpic":
        return "DATA QUERY tablename=userpic,fielddesc=*,filter=*";
      case "reboot":
        return "REBOOT";
      case "set_time": {
        // eSSL ZLM60 / Push 2.4: SET OPTIONS DateTime=... (Return=0).
        // SET TIME:... returns -1002 (not supported) on this firmware.
        // MainTime in INFO stays 1970-01-01 even when RTC is correct (quirk).
        const tz = payload.timezone || "Asia/Kolkata";
        const time = payload.time || formatInTz(new Date(), tz);
        if (payload.format === "set_time") return `SET TIME:${time}`;
        return `SET OPTIONS DateTime=${time}`;
      }
      case "sync_users":
        return payload.deviceUserId
          ? `DATA UPDATE USERINFO PIN=${payload.deviceUserId}\tName=${payload.name || ""}\tPri=${payload.privilege ?? 0}\tPasswd=\tCard=${payload.card || ""}\tGrp=${payload.groupId || 1}`
          : "DATA QUERY USERINFO";
      case "delete_user":
        return `DATA DELETE USERINFO PIN=${payload.deviceUserId || ""}`;
      case "disable_user":
        return `DISABLEUSER:${payload.deviceUserId || ""}`;
      case "enable_user":
        return `ENABLEUSER:${payload.deviceUserId || ""}`;
      default:
        return String(type).toUpperCase();
    }
  }

  parseCommandResult(ctx) {
    // devicecmd upload: form or tab separated id/result/cmd, optionally followed by
    // newline-separated Key=Value lines (e.g. from CMD=INFO).
    const out = [];
    const body = String(ctx.body || "");
    const q = ctx.query || {};
    if (q.id) {
      out.push({ id: normalizeCommandId(q.id), result: q.result || "", cmd: q.cmd || "" });
      return out;
    }
    let lastEntry = null;
    for (const rawLine of body.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (!line.includes("\t") && line.includes("=") && /(?:^|&)ID=/i.test(line)) {
        const kv = Object.fromEntries(new URLSearchParams(line));
        const id = normalizeCommandId(kv.ID || kv.id || "");
        if (id) {
          lastEntry = { id, result: (kv.Return ?? kv.result ?? "").trim(), cmd: (kv.CMD || kv.cmd || "").trim() };
          out.push(lastEntry);
        }
        continue;
      }
      if (lastEntry && line.includes("=") && !/^[0-9a-f-]{8,}\t/i.test(line)) {
        // GET OPTIONS may return comma-separated Key=Value pairs on one line:
        // ATTLOGStamp=0,Stamp=0,
        for (const part of line.split(",")) {
          const eq = part.indexOf("=");
          if (eq <= 0) continue;
          const k = part.slice(0, eq).trim();
          const v = part.slice(eq + 1).trim();
          if (k && !/pass|secret/i.test(k)) {
            if (!lastEntry.info) lastEntry.info = {};
            lastEntry.info[k] = v;
          }
        }
        continue;
      }
      const cols = line.split("\t");
      if (cols.length >= 2) {
        lastEntry = { id: normalizeCommandId(cols[0]), result: cols[1].trim(), cmd: "" };
        out.push(lastEntry);
      }
    }
    return out;
  }
}
