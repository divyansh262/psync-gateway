// eSSL ADMS adapter. eSSL devices (e.g. x2008, MB20) speak the ADMS/PUSH
// protocol with ZKTeco wire framing. This adapter identifies eSSL hardware
// (by serial prefix EUF/ESSL, mfr=eSSL, or eSSL model names) ahead of the
// generic ZKTeco fallback.
import { ZKTecoAdapter } from "../zkteco/index.js";

const ESSL_SERIAL_RE = /^(?:EUF|ESSL)/i;
const ESSL_HINT_RE = /\b(?:essl|x\s*2008|mb20c?|facestation)\b/i;

export class ESSLAdapter extends ZKTecoAdapter {
  constructor() {
    super();
    this.manufacturer = "eSSL";
    this.models = ["x 2008", "MB20", "MB20C", "iClock", "FaceStation"];
    this.protocolVersion = "PUSH-2.4.1 (eSSL)";
  }

  matches(req) {
    if (!super.matches(req)) return false;
    const q = req?.query || {};
    const serial = String(q.SN || q.sn || "").trim();
    const hints = [
      q.mfr,
      q.options,
      q.model,
      q.Model,
      q.DeviceName,
      q["~DeviceName"],
      req?.headers?.["user-agent"],
    ]
      .filter(Boolean)
      .join(" ");
    return ESSL_SERIAL_RE.test(serial) || ESSL_HINT_RE.test(hints);
  }

  parseHandshake(ctx) {
    const h = super.parseHandshake(ctx);
    if (!h) return null;
    return { ...h, manufacturer: "eSSL" };
  }
}
