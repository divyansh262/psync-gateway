// Base protocol adapter. Every manufacturer adapter extends this and declares
// its capabilities. The core application only depends on this interface, so new
// manufacturers can be added without touching business logic.
//
// IMPORTANT: Formats implemented here are the widely-documented ZKTeco/eSSL
// ADMS "PUSH" behaviours (registration, attlog upload, getrequest polling,
// devicecmd). Anything marked `verify: "device"` MUST be confirmed against a
// real device / captured traffic before being relied on in production.

export class BaseAdapter {
  constructor(meta) {
    this.manufacturer = meta.manufacturer;
    this.models = meta.models || [];
    this.firmware = meta.firmware || [];
    this.protocol = meta.protocol || "ADMS";
    this.protocolVersion = meta.protocolVersion || "1.0";
    this.endpoints = meta.endpoints || [];
    this.capabilities = meta.capabilities || {};
  }

  /** Does this adapter recognise the request? */
  // eslint-disable-next-line no-unused-vars
  matches(_req) {
    return false;
  }

  /** Extract device identity + metadata from a handshake/registry request. */
  // eslint-disable-next-line no-unused-vars
  parseHandshake(_ctx) {
    throw new Error("parseHandshake not implemented");
  }

  /** Parse an attendance upload body into normalized punch records. */
  // eslint-disable-next-line no-unused-vars
  parseAttendance(_ctx) {
    return [];
  }

  /** Response body for a successful handshake. */
  handshakeAck() {
    return "OK";
  }

  /** Response body for a successful attendance upload of N records. */
  attendanceAck(count) {
    return `OK: ${count}`;
  }

  /** Response body for getrequest when there are no commands. */
  emptyGetRequest() {
    return "OK";
  }

  /**
   * Build the getrequest / devicecmd response body for queued commands.
   * Returns null when the firmware does not support server-pushed commands.
   */
  // eslint-disable-next-line no-unused-vars
  buildCommandResponse(_device, _commands) {
    return null;
  }

  /** Parse a devicecmd result upload (command acknowledgement). */
  // eslint-disable-next-line no-unused-vars
  parseCommandResult(_ctx) {
    return [];
  }

  /** Whether this adapter can set the device clock. */
  get supportsSetTime() {
    return Boolean(this.capabilities.setTime);
  }
}
