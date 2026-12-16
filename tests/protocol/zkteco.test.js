import { test } from "node:test";
import assert from "node:assert/strict";
import { createProtocolRegistry } from "../../src/protocols/registry.js";

test("registry resolves ZKTeco/eSSL devices on /iclock", () => {
  const reg = createProtocolRegistry();
  const a = reg.resolve({ url: "/iclock/cdata?SN=ABC", method: "GET", query: { SN: "ABC" }, headers: {} });
  assert.ok(a);
  assert.ok(["ZKTeco", "eSSL"].includes(a.manufacturer));
});

test("registry returns null for non-iclock traffic", () => {
  const reg = createProtocolRegistry();
  assert.equal(reg.resolve({ url: "/health", method: "GET", query: {}, headers: {} }), null);
});

test("handshake parses serial + firmware from options", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const hs = a.parseHandshake({ query: { SN: "MB20-001", options: "all&push=1&ver=5.7.1&mfr=ZKTeco" } });
  assert.equal(hs.serial, "MB20-001");
  assert.equal(hs.firmware, "5.7.1");
});

test("attlog parsing extracts punches and maps verify method", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("eSSL");
  const body = "U001\t20260115093000\t0\t1\t\nU002\t20260115093100\t0\t15\t";
  const punches = a.parseAttendance({ query: { table: "attlog" }, body });
  assert.equal(punches.length, 2);
  assert.equal(punches[0].deviceUserId, "U001");
  assert.equal(punches[0].verifyMethod, "fingerprint");
  assert.equal(punches[1].verifyMethod, "face");
});

test("attlog ignores malformed lines", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const punches = a.parseAttendance({ query: { table: "attlog" }, body: "garbage\n\nU1\t20260115093000\t0\t1" });
  assert.equal(punches.length, 1);
});

test("attendance ack format is plain OK (skylinebiz/adms compatible)", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  assert.equal(a.attendanceAck(3), "OK");
  assert.equal(a.handshakeAck(), "OK");
});

test("non-attlog tables produce no punches", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  assert.equal(a.parseAttendance({ query: { table: "operlog2" }, body: "x" }).length, 0);
});

test("attlog handles uppercase table and YYYY-MM-DD HH:MM:SS timestamps from pushver 2.4.1", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("eSSL");
  const body = "101\t2026-12-09 19:30:00\t0\t1\t\n102\t2026-12-09 19:31:00\t0\t15\t";
  const punches = a.parseAttendance({ query: { table: "ATTLOG" }, body });
  assert.equal(punches.length, 2);
  assert.equal(punches[0].deviceUserId, "101");
  assert.equal(punches[0].timeRaw, "2026-12-09 19:30:00");
  assert.equal(punches[0].verifyMethod, "fingerprint");
  assert.equal(punches[1].verifyMethod, "face");
});

test("handshake parses firmware from INFO and protocolVersion from pushver", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const hs = a.parseHandshake({
    query: { SN: "EUF7263000673", pushver: "2.4.1", INFO: "ZLM60-NF28VA-Ver2.0.12,1,1,11,192.168.1.31" },
  });
  assert.equal(hs.serial, "EUF7263000673");
  assert.equal(hs.firmware, "ZLM60-NF28VA-Ver2.0.12");
  assert.equal(hs.protocolVersion, "PUSH-2.4.1");
});

test("parseCommandResult handles key=value devicecmd lines", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const res = a.parseCommandResult({ query: {}, body: "ID=cmd-1&Return=0&CMD=INFO\n" });
  assert.deepEqual(res, [{ id: "cmd-1", result: "0", cmd: "INFO" }]);
});

test("handshakeAck returns ADMS GET OPTION FROM block for pushver/aspx options=all", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const ack = a.handshakeAck({
    endpoint: "/iclock/cdata.aspx",
    query: { SN: "EUF7263000673", options: "all", pushver: "2.4.1" },
  });
  assert.match(ack, /^GET OPTION FROM: EUF7263000673\n/);
  // 0 = epoch = "I have nothing, send everything". Standard force-resend
  // value (NzeStan, StandTech Push 2.4.1, Laravel ADMS FAQ); 9999 can be
  // read as a far-future date and suppress uploads entirely.
  assert.match(ack, /ATTLOGStamp=0/);
  assert.match(ack, /OPERLOGStamp=0/);
  assert.match(ack, /TransFlag=1111111111/);
  assert.match(ack, /Realtime=1/);
  assert.match(ack, /\n/);
  assert.equal(a.handshakeAck(), "OK");
});

test("registry detects eSSL devices by EUF serial prefix ahead of ZKTeco", () => {
  const reg = createProtocolRegistry();
  const a = reg.resolve({
    url: "/iclock/cdata.aspx?SN=EUF7263000673&options=all&pushver=2.4.1&DeviceType=att",
    method: "GET",
    query: { SN: "EUF7263000673", options: "all", pushver: "2.4.1", DeviceType: "att" },
    headers: {},
  });
  assert.equal(a.manufacturer, "eSSL");
  const hs = a.parseHandshake({
    query: { SN: "EUF7263000673", options: "all", pushver: "2.4.1", DeviceType: "att" },
  });
  assert.equal(hs.manufacturer, "eSSL");
  assert.equal(hs.model, null);
});

test("parseOperlogUsers extracts USER records without storing password", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const users = a.parseOperlogUsers({
    query: { table: "OPERLOG" },
    body: "USER PIN=101\tName=Divyansh\tPri=14\tPasswd=secret123\tCard=4455\tGrp=1\nOPLOG 3\t0\t2026-12-09\n",
  });
  assert.equal(users.length, 1);
  assert.equal(users[0].deviceUserId, "101");
  assert.equal(users[0].name, "Divyansh");
  assert.equal(users[0].privilege, "14");
  assert.equal(users[0].card, "4455");
  assert.equal(users[0].hasPassword, true);
  assert.equal(users[0].rawMeta.Passwd, undefined);
});

test("serializeCommand emits real ADMS opcodes", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  assert.equal(a.serializeCommand("read_info", {}), "INFO");
  assert.equal(
    a.serializeCommand("pull_attendance", {}),
    "DATA QUERY ATTLOG StartTime=1970-01-01 00:00:00\tEndTime=2035-12-31 23:59:59"
  );
  // Bare "DATA QUERY ATTLOG" is accepted (Return=0) by ZLM60 but never uploads —
  // StartTime/EndTime are mandatory, so unfiltered also gets a full range.
  assert.equal(
    a.serializeCommand("pull_attendance", { unfiltered: true }),
    "DATA QUERY ATTLOG StartTime=1970-01-01 00:00:00\tEndTime=2035-12-31 23:59:59"
  );
  assert.equal(
    a.serializeCommand("pull_attendance", { mode: "tabledata" }),
    "DATA QUERY tablename=attlog,fielddesc=*,filter=*"
  );
  assert.equal(a.serializeCommand("pull_users", {}), "DATA QUERY USERINFO");
  assert.equal(a.serializeCommand("check", {}), "CHECK");
  assert.equal(
    a.serializeCommand("set_time", { time: "2026-12-11 14:30:00" }),
    "SET OPTIONS DateTime=2026-12-11 14:30:00"
  );
  assert.equal(
    a.serializeCommand("set_time", { time: "2026-12-11 14:30:00", format: "set_time" }),
    "SET TIME:2026-12-11 14:30:00"
  );
  assert.match(
    a.serializeCommand("set_time", {}),
    /^SET OPTIONS DateTime=\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
  );
});

test("buildCommandResponse sends full hyphenless CmdID with trailing newline", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const id = "fe3663cc-7803-43c7-a2ad-4e3b8d9554c5";
  const framed = a.buildCommandResponse(null, [{ id, command_type: "check", command_payload: {} }]);
  assert.equal(framed, "C:fe3663cc780343c7a2ad4e3b8d9554c5:CHECK\n");
  const parsed = a.parseCommandResult({ query: {}, body: "ID=fe3663cc780343c7&Return=0&CMD=CHECK" });
  assert.deepEqual(parsed, [{ id: "fe3663cc780343c7", result: "0", cmd: "CHECK" }]);
  const parsedFull = a.parseCommandResult({ query: {}, body: "ID=fe3663cc780343c7a2ad4e3b8d9554c5&Return=0&CMD=CHECK" });
  assert.equal(parsedFull[0].id, id);
});

test("parseInfo parses all 13 comma-separated fields from ZKTeco INFO", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const info = a.parseInfo("ZLM60-NF28VA-Ver2.0.12,1,1,33,192.168.1.31,10,7,12,0,110,0,0,0");
  assert.equal(info.firmware, "ZLM60-NF28VA-Ver2.0.12");
  assert.equal(info.userCount, 1);
  assert.equal(info.fpCount, 1);
  assert.equal(info.attlogCount, 33);
  assert.equal(info.lanIp, "192.168.1.31");
  assert.equal(info.fpAlgVer, "10");
  assert.equal(info.faceAlgVer, "7");
  assert.equal(info.faceImgSupport, 12);
  assert.equal(info.faceCount, 0);
  assert.equal(info.devFunFlag, 110);
});

test("parseOperlogData extracts USER, FP, BIODATA, USERPIC, OPLOG, and OPTIONS", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const parsed = a.parseOperlogData({
    query: { table: "OPERLOG" },
    body: [
      "USER PIN=1\tName=RGl2eWFuc2g=\tPri=14\tPasswd=123\tCard=9988\tGrp=1\tTZ=0000000100000000",
      "FP PIN=1\tFID=6\tSize=1220\tValid=1\tTMP=QUJDREVGRw==",
      "BIODATA Pin=1\tNo=0\tIndex=1\tValid=1\tDuress=0\tType=9\tMajorVer=5\tMinorVer=8\tFormat=0\tTmp=WFla",
      "USERPIC PIN=1\tSize=4\tContent=AQID",
      "OPLOG 4\t1\t2026-12-09 22:10:45\t0\t0\t0\t0",
    ].join("\n"),
  });
  assert.equal(parsed.users.length, 1);
  assert.equal(parsed.users[0].name, "Divyansh");
  assert.equal(parsed.users[0].rawName, "RGl2eWFuc2g=");
  assert.equal(parsed.users[0].hasPassword, true);
  assert.equal(parsed.biometrics.length, 3);
  assert.equal(parsed.biometrics[0].biometricType, "fingerprint");
  assert.equal(parsed.biometrics[0].bioIndex, "6");
  assert.equal(parsed.biometrics[1].biometricType, "face");
  assert.equal(parsed.biometrics[2].biometricType, "photo");
  assert.equal(parsed.operationLogs.length, 1);
  assert.equal(parsed.operationLogs[0].opType, "4");
  assert.equal(parsed.operationLogs[0].opName, "enter_menu");
  assert.equal(parsed.operationLogs[0].opWho, "1");
});

test("parseAttendance supports rtlog/querydata key-value format and punch states", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const punches = a.parseAttendance({
    endpoint: "/iclock/querydata.aspx",
    query: { type: "attlog" },
    body: "Pin=7\tVerifyTime=2026-12-10 09:00:00\tStatus=1\tVerify=15\tWorkCode=12\n",
  });
  assert.equal(punches.length, 1);
  assert.equal(punches[0].deviceUserId, "7");
  assert.equal(punches[0].punchState, "check_out");
  assert.equal(punches[0].verifyMethod, "face");
  assert.equal(punches[0].workcode, "12");
});

test("parseCommandResult extracts multi-line CMD=INFO hardware properties and decodeDeviceName drops encrypted base64 from name while keeping rawName", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  assert.ok(reg.resolve({ url: "/ICLOCK/cdata.aspx?SN=ABC", method: "GET", query: { SN: "ABC" }, headers: {} }));
  assert.ok(reg.resolve({ url: "/iclock?SN=ABC", method: "GET", query: { SN: "ABC" }, headers: {} }));
  const res = a.parseCommandResult({
    query: {},
    body: "ID=abc123&Return=0&CMD=INFO\n~DeviceName=x 2008\nMAC=00:17:61:12:84:8a\nTransactionCount=33\n",
  });
  assert.equal(res.length, 1);
  assert.equal(res[0].info["~DeviceName"], "x 2008");
  assert.equal(res[0].info.MAC, "00:17:61:12:84:8a");
  assert.equal(res[0].info.TransactionCount, "33");

  const encUser = a.parseOperlogUsers({
    query: { table: "OPERLOG" },
    body: "USER PIN=1\tName=iw/+pLUUrv6fpejCC1diXw==\tPri=0\n",
  });
  assert.equal(encUser[0].name, null);
  assert.equal(encUser[0].rawName, "iw/+pLUUrv6fpejCC1diXw==");
});

test("handshakeAck returns server time for rtdata type=time", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const ack = a.handshakeAck({
    endpoint: "/iclock/rtdata.aspx",
    query: { SN: "EUF7263000673", type: "time" },
  });
  assert.match(ack, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
});

test("handshakeAck handles options=all without pushver, /iclock/registry, and /iclock/push", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");

  const plainOpts = a.handshakeAck({
    endpoint: "/iclock/cdata",
    query: { SN: "EUF7263000673", options: "all" },
  });
  assert.match(plainOpts, /^GET OPTION FROM: EUF7263000673\n/);
  assert.match(plainOpts, /Stamp=0/);

  const regAck = a.handshakeAck({
    endpoint: "/iclock/registry",
    query: { SN: "EUF7263000673" },
  });
  assert.match(regAck, /^RegistryCode=/);

  const pushAck = a.handshakeAck({
    endpoint: "/iclock/push",
    query: { SN: "EUF7263000673" },
  });
  assert.match(pushAck, /ServerVersion=3\.0\.1/);
  assert.match(pushAck, /TransTables=User\tTransaction/);
});

test("parseAttendance supports SDK transaction table and ATTLOG prefix", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  const punches = a.parseAttendance({
    endpoint: "/iclock/cdata",
    query: { table: "transaction" },
    body: [
      "Pin=42\tVerified=1\tInOutState=0\tTime_second=2026-12-16 11:20:00\tCardno=9988",
      "ATTLOG 43\t2026-12-16 11:25:00\t1\t15",
    ].join("\n"),
  });
  assert.equal(punches.length, 2);
  assert.equal(punches[0].deviceUserId, "42");
  assert.equal(punches[0].verifyMethod, "fingerprint");
  assert.equal(punches[0].punchState, "check_in");
  assert.equal(punches[1].deviceUserId, "43");
  assert.equal(punches[1].verifyMethod, "face");
  assert.equal(punches[1].punchState, "check_out");
});

test("serializeCommand supports enable_user", () => {
  const reg = createProtocolRegistry();
  const a = reg.byManufacturer("ZKTeco");
  assert.equal(a.capabilities.enableUser, true);
  assert.equal(a.serializeCommand("enable_user", { deviceUserId: "101" }), "ENABLEUSER:101");
});




