// Adapter registry + request dispatcher. Selects the right adapter for an
// incoming device request and captures metadata for unsupported devices so the
// exact protocol information needed for a new integration is logged.
import { ZKTecoAdapter } from "./zkteco/index.js";
import { ESSLAdapter } from "./essl/index.js";

export function createProtocolRegistry() {
  // Check specific OEMs (eSSL) before the generic ZKTeco ADMS fallback.
  const adapters = [new ESSLAdapter(), new ZKTecoAdapter()];

  return {
    adapters,
    // Pick the first adapter whose matches() returns true.
    resolve(req) {
      return adapters.find((a) => a.matches(req)) || null;
    },
    byManufacturer(name) {
      const n = String(name || "").toLowerCase();
      return adapters.find((a) => a.manufacturer.toLowerCase() === n) || null;
    },
    // Capture everything we can about an unknown protocol for later integration.
    describeUnknown(req, body) {
      const q = req.query || {};
      return {
        url: req.url,
        method: req.method,
        query: q,
        headers: {
          "user-agent": req.headers?.["user-agent"] || null,
          "content-type": req.headers?.["content-type"] || null,
        },
        bodyPreview: String(body || "").slice(0, 500),
      };
    },
  };
}
