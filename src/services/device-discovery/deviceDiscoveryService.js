// Device discovery: when an unknown device contacts the gateway, record it as
// DISCOVERED/UNCLAIMED with full metadata. Never auto-associate a gym.
import { metrics } from "../../metrics/registry.js";

export function createDeviceDiscoveryService({ deviceRepo, eventRepo, logger }) {
  return {
    // Called on every device request. Idempotent upsert by serial.
    async discover({ serial, manufacturer, model, firmware, protocol, protocolVersion, deviceName, sourceIp, sourcePort, requestId, endpoint }) {
      const device = await deviceRepo.upsertDiscovered({
        serial, manufacturer, model, firmware, protocol, protocolVersion, deviceName, sourceIp, sourcePort,
      });
      if (device.status === "DISCOVERED" || device.status === "UNCLAIMED") {
        logger.info(
          { deviceId: device.id, serial, manufacturer, model, ip: sourceIp, endpoint },
          "device discovered"
        );
      }
      await eventRepo.record({
        deviceId: device.id,
        requestId,
        eventType: "handshake",
        endpoint,
        sourceIp,
        protocol,
        processingStatus: "discovered",
        metadata: { serial, manufacturer, model, firmware },
      });
      return device;
    },
    async listDiscovered(opts) {
      return deviceRepo.listDiscovered(opts);
    },
  };
}
