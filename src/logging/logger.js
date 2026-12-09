// Structured JSON logging via pino. Every log line carries a request/device
// correlation id where available. Sensitive payloads are never logged.
import pino from "pino";

export function createLogger({ level = "info", isProd = false } = {}) {
  return pino({
    level,
    base: { service: "psync-biometric-gateway" },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        "password",
        "passwords",
        "*.password",
        "*.pin",
        "*.fingerprint",
        "*.face",
        "*.template",
      ],
      censor: "[redacted]",
    },
    formatters: {
      level: (label) => ({ level: label }),
    },
    // Always JSON: production-grade and parseable by log shippers.
  });
}
