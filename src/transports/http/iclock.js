// Device-facing HTTP transport for native ADMS/PUSH devices.
// Listens on the legacy HTTP port. Responds with the plain-text acknowledgements
// devices expect. Every request is: identified -> discovered -> handled ->
// heartbeat-touch -> acknowledged, in that order.
//
// This plugin is registered on the DEVICE listener only (never the management
// listener), so device traffic can be isolated at the network/proxy layer.
import { metrics } from "../../metrics/registry.js";
import { deviceLocalToUtc } from "../../utils/time.js";

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || null;
}

function normalizeEndpoint(rawPath) {
  return String(rawPath || "").replace(/\.aspx$/i, "").toLowerCase();
}

// A device clears its local buffer on any 2xx ack. Never acknowledge a batch
// until every nonblank row has been stored, matched as unmatched, or found to
// be an already-saved retry.
function countNonblankRows(rawBody) {
  return String(rawBody || "")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "").length;
}

class AttendanceAckError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const DATA_TABLES = new Set([
  "operlog",
  "user",
  "userinfo",
  "biodata",
  "templatev10",
  "userpic",
  "biophoto",
  "attphoto",
  "options",
  "tabledata",
  "transaction",
]);

function extractOperlog(adapter, ctx) {
  if (typeof adapter.parseOperlogData === "function") {
    return adapter.parseOperlogData(ctx);
  }
  const users = typeof adapter.parseOperlogUsers === "function" ? adapter.parseOperlogUsers(ctx) : [];
  return { users, biometrics: [], operationLogs: [], attPhotos: [], deviceOptions: {} };
}

export default async function iclockRoutes(app, opts) {
  const {
    registry, discovery, attendance, commandService: commands, deviceRepo,
    deviceUserRepo, deviceDataRepo, telemetryRepo, eventRepo, config, logger,
  } = opts;

  // Legacy ADMS firmware may POST tab-delimited text with form or binary content-types.
  app.addContentTypeParser(
    ["application/x-www-form-urlencoded", "application/octet-stream"],
    { parseAs: "string" },
    (_req, body, done) => done(null, body)
  );
  // Catch-all: some firmware sends attlog with unusual/missing content-types.
  app.addContentTypeParser("*", { parseAs: "string" }, (_req, body, done) => done(null, body));

  // Log every /iclock hit before routing so dropped bodies are visible.
  app.addHook("onRequest", async (req) => {
    if (!String(req.url).toLowerCase().startsWith("/iclock")) return;
    logger.info(
      {
        requestId: req.id,
        method: req.method,
        url: req.url,
        contentType: req.headers["content-type"] || null,
        contentLength: req.headers["content-length"] || null,
        ua: req.headers["user-agent"] || null,
        ip: req.ip || req.socket?.remoteAddress || null,
      },
      "iclock raw request"
    );
  });

  // Register /iclock and /iclock/* (all methods).
  const handleIclock = async (req, reply) => {
    const started = process.hrtime.bigint();
    const requestId = req.id;
    const ip = clientIp(req);
    const endpoint = req.url.split("?")[0];
    const route = normalizeEndpoint(endpoint);
    const method = req.method;

    // 1. Resolve adapter.
    const adapter = registry.resolve(req);
    if (!adapter) {
      const desc = registry.describeUnknown(req, req.body);
      logger.warn({ requestId, ip, desc }, "unsupported device protocol");
      await eventRepo.record({
        requestId, eventType: "unsupported", endpoint, method, sourceIp: ip,
        processingStatus: "unsupported", metadata: { url: desc.url, ua: desc.headers["user-agent"] },
      });
      metrics.protocolErrors.inc({ manufacturer: "unknown", code: "unsupported" });
      reply.type("text/plain");
      return reply.code(200).send("OK");
    }

    // 2. Identify + discover device.
    const hs = adapter.parseHandshake({ query: req.query, headers: req.headers, body: req.body, method, url: req.url });
    if (!hs || !hs.serial) {
      metrics.protocolErrors.inc({ manufacturer: adapter.manufacturer, code: "no_serial" });
      logger.warn({ requestId, ip, endpoint, method, query: req.query, bodyBytes: String(req.body || "").length }, "device request missing serial");
      reply.type("text/plain");
      return reply.code(400).send("ERR:NO_SERIAL");
    }

    // Always log every device hit so missed attlog/edata paths are visible.
    logger.info(
      {
        requestId, ip, deviceId: undefined, serial: hs.serial, method, endpoint,
        query: req.query, contentType: req.headers["content-type"] || null,
        bodyBytes: String(req.body || "").length,
        bodyPreview: method === "POST" ? String(req.body || "").slice(0, 300) : undefined,
      },
      "device request"
    );

    const device = await discovery.discover({
      serial: hs.serial, manufacturer: hs.manufacturer, model: hs.model, firmware: hs.firmware,
      protocol: hs.protocol, protocolVersion: hs.protocolVersion, deviceName: hs.deviceName,
      sourceIp: ip, sourcePort: req.socket?.remotePort || null, requestId, endpoint,
    });

    const table = String(req.query?.table || req.query?.tablename || req.query?.type || "").toLowerCase();
    let body = "OK";
    let status = "ok";

    async function processDataUpload(rawBody, sourceKind) {
      const ctx = { query: req.query, body: rawBody, endpoint, method };
      const punches = adapter.parseAttendance(ctx);
      const parsed = extractOperlog(adapter, ctx);

      let attSummary = { received: 0, stored: 0, duplicate: 0, unmatched: 0, invalid: 0, failed: 0 };
      if (punches.length > 0) {
        attSummary = await attendance.ingest(device, punches);
        const accounted = attSummary.stored + attSummary.unmatched + attSummary.duplicate;
        if (attSummary.failed > 0 || attSummary.invalid > 0 || accounted < punches.length) {
          throw new AttendanceAckError(
            "ERR:STORAGE",
            `${sourceKind} attendance not fully stored: ${accounted}/${punches.length}`
          );
        }
      }

      const savedUsers = deviceUserRepo && parsed.users.length
        ? await deviceUserRepo.upsertMany(device.id, parsed.users)
        : 0;

      const savedBio = deviceDataRepo && parsed.biometrics.length
        ? await deviceDataRepo.upsertBiometrics(device.id, parsed.biometrics)
        : 0;

      const opLogsWithUtc = parsed.operationLogs.map((op) => ({
        ...op,
        occurredAt: (op.timeRaw ? deviceLocalToUtc(op.timeRaw, device.timezone || "Asia/Kolkata") : null) || op.occurredAtLocal,
      }));
      const savedOps = deviceDataRepo && opLogsWithUtc.length
        ? await deviceDataRepo.upsertOperationLogs(device.id, opLogsWithUtc)
        : 0;

      const photosWithUtc = parsed.attPhotos.map((p) => ({
        ...p,
        punchedAt: p.timeRaw ? deviceLocalToUtc(p.timeRaw, device.timezone || "Asia/Kolkata") : null,
      }));
      const savedPhotos = deviceDataRepo && photosWithUtc.length
        ? await deviceDataRepo.upsertAttPhotos(device.id, photosWithUtc)
        : 0;

      const optKeys = Object.keys(parsed.deviceOptions || {});
      if (optKeys.length > 0) {
        if (telemetryRepo) {
          await telemetryRepo.record(device.id, "device_options", parsed.deviceOptions, "device");
        }
        if (typeof deviceRepo.updateInfo === "function") {
          await deviceRepo.updateInfo(device.id, {
            deviceName: parsed.deviceOptions["~DeviceName"] || parsed.deviceOptions.DeviceName || null,
            model: parsed.deviceOptions.Model || parsed.deviceOptions.DeviceType || null,
            firmware: parsed.deviceOptions.FirmVer || parsed.deviceOptions["~ZKFPVersion"] || null,
            lanIp: parsed.deviceOptions.IPAddress || null,
            deviceInfo: { options: parsed.deviceOptions },
          });
        }
      }

      const totalSaved = punches.length + savedUsers + savedBio + savedOps + savedPhotos + (optKeys.length ? 1 : 0);
      const preview = rawBody
        .slice(0, 200)
        .replace(/Passwd=[^\t\r\n]*/gi, "Passwd=***")
        .replace(/TMP=[^\t\r\n]*/gi, "TMP=***");

      logger.info(
        {
          deviceId: device.id,
          serial: device.serial_number,
          sourceKind,
          table,
          bodyBytes: rawBody.length,
          punches: punches.length,
          usersParsed: parsed.users.length,
          usersSaved: savedUsers,
          biometricsSaved: savedBio,
          opLogsSaved: savedOps,
          photosSaved: savedPhotos,
          optionsKeys: optKeys.length,
          preview,
        },
        "device data upload processed"
      );

      await eventRepo.record({
        deviceId: device.id,
        requestId,
        eventType: punches.length > 0 && table === "attlog" ? "attendance" : (table || sourceKind),
        endpoint,
        method,
        sourceIp: ip,
        protocol: adapter.protocol,
        processingStatus: "processed",
        metadata: {
          table,
          sourceKind,
          bodyBytes: rawBody.length,
          ...attSummary,
          usersParsed: parsed.users.length,
          usersSaved: savedUsers,
          biometricsSaved: savedBio,
          opLogsSaved: savedOps,
          photosSaved: savedPhotos,
          optionsKeys: optKeys.length,
        },
      });

      return { totalSaved, punchesCount: punches.length, savedUsers };
    }

    try {
      // 3. Route by endpoint / table.
      // Attendance arrives via cdata?table=attlog|rtlog|transaction or edata?table=ATTLOG.
      const isAttendancePost =
        method === "POST" &&
        (table === "attlog" || table === "rtlog" || table === "transaction") &&
        (route === "/iclock/cdata" || route === "/iclock/edata");
      if (isAttendancePost) {
        const rawBody = String(req.body || "");
        const expectedRows = countNonblankRows(rawBody);
        let punches;
        try {
          punches = adapter.parseAttendance({ query: req.query, body: rawBody, endpoint });
        } catch (err) {
          throw new AttendanceAckError("ERR:MALFORMED", `attendance parse error: ${err.message}`);
        }
        if (expectedRows > 0 && punches.length === 0) {
          logger.warn(
            { deviceId: device.id, serial: device.serial_number, table, bodyBytes: rawBody.length, sampleCols: rawBody.split(/\r?\n/)[0]?.split("\t").length || 0 },
            "attlog body contained no parseable punches"
          );
          await eventRepo.record({
            deviceId: device.id, requestId, eventType: "attendance", endpoint, method, sourceIp: ip,
            protocol: adapter.protocol, processingStatus: "failed",
            metadata: { table, expectedRows, parsed: 0, reason: "malformed_batch" },
          });
          // Do not ack: the device would drop rows the gateway never stored.
          throw new AttendanceAckError("ERR:MALFORMED", "attlog body contained no parseable punches");
        }

        const summary = await attendance.ingest(device, punches);
        const accounted = summary.stored + summary.unmatched + summary.duplicate;
        if (summary.failed > 0 || summary.invalid > 0 || accounted < expectedRows) {
          await eventRepo.record({
            deviceId: device.id, requestId, eventType: "attendance", endpoint, method, sourceIp: ip,
            protocol: adapter.protocol, processingStatus: "failed",
            metadata: { table, expectedRows, ...summary, reason: "storage_failure" },
          });
          throw new AttendanceAckError(
            "ERR:STORAGE",
            `attendance not fully stored: ${accounted}/${expectedRows}`
          );
        }

        logger.info(
          { deviceId: device.id, serial: device.serial_number, table, bodyBytes: rawBody.length, parsed: punches.length, ...summary },
          "cdata upload processed"
        );
        // Ack only the rows that are safely accounted for.
        body = `OK: ${accounted}`;
        await eventRepo.record({
          deviceId: device.id, requestId, eventType: "attendance", endpoint, method, sourceIp: ip,
          protocol: adapter.protocol, processingStatus: "processed",
          metadata: { table, received: summary.received, stored: summary.stored, duplicate: summary.duplicate, unmatched: summary.unmatched, invalid: summary.invalid },
        });
      } else if (method === "POST" && route === "/iclock/cdata" && DATA_TABLES.has(table)) {
        const rawBody = String(req.body || "");
        const res = await processDataUpload(rawBody, "cdata");
        body = table === "options"
          ? "OK"
          : adapter.attendanceAck(table === "operlog" ? (res.savedUsers || res.totalSaved) : res.totalSaved);
      } else if (method === "POST" && (route === "/iclock/querydata" || route === "/iclock/edata")) {
        const rawBody = String(req.body || "");
        const res = await processDataUpload(rawBody, "querydata");
        body = adapter.attendanceAck(res.totalSaved);
      } else if (route === "/iclock/getrequest") {
        const { body: cmdBody } = await commands.dispatch(device);
        body = cmdBody;
        const info = typeof adapter.parseInfo === "function" ? adapter.parseInfo(req.query?.INFO) : null;
        if (info) {
          if (telemetryRepo) await telemetryRepo.record(device.id, "device_info", info, "device");
          if (typeof deviceRepo.updateInfo === "function") {
            await deviceRepo.updateInfo(device.id, {
              firmware: info.firmware,
              lanIp: info.lanIp,
              deviceInfo: info,
            });
          }
        }
        await eventRepo.record({
          deviceId: device.id, requestId, eventType: "getrequest", endpoint, method, sourceIp: ip,
          protocol: adapter.protocol, processingStatus: "processed",
          metadata: { info: req.query?.INFO || null },
        });
      } else if (route === "/iclock/devicecmd") {
        const rawBody = String(req.body || "");
        const results = adapter.parseCommandResult({ query: req.query, body: rawBody });
        logger.info(
          { deviceId: device.id, serial: device.serial_number, results, rawBody: rawBody.slice(0, 1000) },
          "devicecmd callback received"
        );
        for (const r of results) {
          if (r.info && Object.keys(r.info).length > 0) {
            if (telemetryRepo) {
              await telemetryRepo.record(device.id, "device_capabilities", r.info, "device");
            }
            if (typeof deviceRepo.updateInfo === "function") {
              await deviceRepo.updateInfo(device.id, {
                model: r.info["~DeviceName"] || r.info.DeviceName || r.info.Model || null,
                deviceName: r.info["~DeviceName"] || r.info.DeviceName || null,
                lanIp: r.info.IPAddress || null,
                deviceInfo: {
                  capabilities: r.info,
                  mac: r.info.MAC || null,
                  maxAttLogCount: r.info["~MaxAttLogCount"] ? Number(r.info["~MaxAttLogCount"]) : null,
                  maxUserCount: r.info["~MaxUserCount"] ? Number(r.info["~MaxUserCount"]) : null,
                  maxFingerCount: r.info["~MaxFingerCount"] ? Number(r.info["~MaxFingerCount"]) : null,
                  transactionCount: r.info.TransactionCount ? Number(r.info.TransactionCount) : null,
                },
              });
            }
          }
          if (r.result === "OK" || r.result === "1" || r.result === "0") await commands.complete(r.id, r);
          else await commands.acknowledge(r.id, r);
        }
        body = "OK";
        await eventRepo.record({
          deviceId: device.id, requestId, eventType: "devicecmd", endpoint, method, sourceIp: ip,
          protocol: adapter.protocol, processingStatus: "processed", metadata: { results: results.length },
        });
      } else {
        // Registration / registry / push / cdata GET -> handshake ack.
        const rawBody = String(req.body || "");
        logger.info(
          { deviceId: device.id, serial: device.serial_number, method, endpoint, query: hs.raw?.query || req.query, bodyBytes: rawBody.length },
          "device registration/handshake"
        );
        if (route === "/iclock/registry" && rawBody.trim()) {
          await processDataUpload(rawBody, "registry");
        }
        if (hs.raw?.query && typeof deviceRepo.updateInfo === "function") {
          await deviceRepo.updateInfo(device.id, {
            deviceInfo: { handshakeQuery: hs.raw.query },
          });
        }
        body = adapter.handshakeAck({ query: req.query, endpoint, method, serial: hs.serial });
        logger.info(
          { deviceId: device.id, serial: device.serial_number, method, endpoint, responsePreview: String(body).slice(0, 400) },
          "handshake response"
        );
        await eventRepo.record({
          deviceId: device.id, requestId, eventType: "registration", endpoint, method, sourceIp: ip,
          protocol: adapter.protocol, processingStatus: "processed",
          metadata: { query: hs.raw?.query || {}, bodyPreview: rawBody ? rawBody.slice(0, 200) : null },
        });
      }
    } catch (err) {
      status = "error";
      const isAckError = err instanceof AttendanceAckError;
      // A 2xx here tells the device to clear its buffer. Never do that when
      // storage failed or the batch was malformed: let the device retry.
      const code = isAckError ? err.code : "ERR:HANDLER";
      const httpCode = isAckError ? (code === "ERR:MALFORMED" ? 400 : 503) : 500;
      metrics.protocolErrors.inc({ manufacturer: adapter.manufacturer, code: isAckError ? code : "handler_error" });
      logger.error({ err: err.message, code, requestId, deviceId: device.id, endpoint }, "device request handler error");
      await deviceRepo.recordFailure(device.id);
      reply.type("text/plain");
      return reply.code(httpCode).send(code);
    }

    // 4. Heartbeat touch with measured response time.
    const responseTimeMs = Number(process.hrtime.bigint() - started) / 1e6;
    await deviceRepo.touch({
      id: device.id, sourceIp: ip, sourcePort: req.socket?.remotePort || null,
      endpoint, responseTimeMs: Math.round(responseTimeMs), status,
    });

    metrics.deviceRequests.inc({ manufacturer: adapter.manufacturer, endpoint, status });
    metrics.httpRequestsTotal.inc({ listener: "device", method, route: endpoint, status: "200" });
    metrics.httpRequestDuration.observe({ listener: "device", method, route: endpoint }, responseTimeMs / 1000);

    reply.type("text/plain");
    // Log what we actually send back (short) so protocol issues are diagnosable.
    if (method === "GET" || (typeof body === "string" && body.length < 500)) {
      logger.debug?.({ requestId, endpoint, method, responsePreview: String(body).slice(0, 300) }, "device response");
    }
    return reply.code(200).send(body);
  };
  app.all("/iclock", handleIclock);
  app.all("/iclock/*", handleIclock);
}
