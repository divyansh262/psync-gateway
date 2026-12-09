// Device-facing HTTP transport for native ADMS/PUSH devices.
// Listens on the legacy HTTP port. Responds with the plain-text acknowledgements
// devices expect. Every request is: identified -> discovered -> handled ->
// heartbeat-touch -> acknowledged, in that order.
//
// This plugin is registered on the DEVICE listener only (never the management
// listener), so device traffic can be isolated at the network/proxy layer.
import { metrics } from "../../metrics/registry.js";

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || null;
}

function normalizeEndpoint(rawPath) {
  return String(rawPath || "").replace(/\.aspx$/i, "").toLowerCase();
}

export default async function iclockRoutes(app, opts) {
  const { registry, discovery, attendance, commandService: commands, deviceRepo, eventRepo, config, logger } = opts;

  // Legacy ADMS firmware may POST tab-delimited text with form or binary content-types.
  app.addContentTypeParser(
    ["application/x-www-form-urlencoded", "application/octet-stream"],
    { parseAs: "string" },
    (_req, body, done) => done(null, body)
  );

  // Register a catch-all for the /iclock prefix (all methods).
  app.all("/iclock/*", async (req, reply) => {
    const started = process.hrtime.bigint();
    const requestId = req.id;
    const ip = clientIp(req);
    const endpoint = req.url.split("?")[0];
    const route = normalizeEndpoint(endpoint);
    const method = req.method;

    // 1. Resolve adapter.
    const adapter = registry.resolve(req);
    if (!adapter) {
      // Unknown protocol: capture safely, do not expose sensitive data.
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
      reply.type("text/plain");
      return reply.code(400).send("ERR:NO_SERIAL");
    }

    const device = await discovery.discover({
      serial: hs.serial, manufacturer: hs.manufacturer, model: hs.model, firmware: hs.firmware,
      protocol: hs.protocol, protocolVersion: hs.protocolVersion, deviceName: hs.deviceName,
      sourceIp: ip, sourcePort: req.socket?.remotePort || null, requestId, endpoint,
    });

    const table = String(req.query?.table || "").toLowerCase();
    let body = "OK";
    let status = "ok";

    try {
      // 3. Route by endpoint / table.
      if (method === "POST" && route === "/iclock/cdata" && (table === "attlog" || table === "operlog")) {
        const punches = adapter.parseAttendance({ query: req.query, body: req.body });
        const summary = await attendance.ingest(device, punches);
        logger.info(
          { deviceId: device.id, serial: device.serial_number, table, bodyBytes: String(req.body || "").length, parsed: punches.length, ...summary },
          "cdata upload processed"
        );
        body = adapter.attendanceAck(punches.length);
        await eventRepo.record({
          deviceId: device.id, requestId, eventType: "attendance", endpoint, method, sourceIp: ip,
          protocol: adapter.protocol, processingStatus: "processed",
          metadata: { table, received: summary.received, stored: summary.stored, duplicate: summary.duplicate, unmatched: summary.unmatched, invalid: summary.invalid },
        });
      } else if (route === "/iclock/getrequest") {
        const { body: cmdBody } = await commands.dispatch(device);
        body = cmdBody;
        await eventRepo.record({
          deviceId: device.id, requestId, eventType: "getrequest", endpoint, method, sourceIp: ip,
          protocol: adapter.protocol, processingStatus: "processed",
          metadata: { info: req.query?.INFO || null },
        });
      } else if (route === "/iclock/devicecmd") {
        const results = adapter.parseCommandResult({ query: req.query, body: req.body });
        for (const r of results) {
          if (r.result === "OK" || r.result === "1") await commands.complete(r.id, r);
          else await commands.acknowledge(r.id, r);
        }
        body = "OK";
        await eventRepo.record({
          deviceId: device.id, requestId, eventType: "devicecmd", endpoint, method, sourceIp: ip,
          protocol: adapter.protocol, processingStatus: "processed", metadata: { results: results.length },
        });
      } else {
        // Registration / registry / other -> handshake ack.
        body = adapter.handshakeAck({ query: req.query, endpoint, method, serial: hs.serial });
      }
    } catch (err) {
      status = "error";
      metrics.protocolErrors.inc({ manufacturer: adapter.manufacturer, code: "handler_error" });
      logger.error({ err: err.message, requestId, deviceId: device.id, endpoint }, "device request handler error");
      await deviceRepo.recordFailure(device.id);
      reply.type("text/plain");
      return reply.code(200).send("OK"); // never break the device; it will retry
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
    return reply.code(200).send(body);
  });
}
