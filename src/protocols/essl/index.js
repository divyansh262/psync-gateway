// eSSL ADMS adapter. eSSL devices (e.g. MB20) speak the same ADMS/PUSH protocol
// as ZKTeco. This adapter specialises identity/capabilities while reusing the
// ZKTeco wire format. Model/firmware compatibility MUST be confirmed on the real
// device (see docs/real-device-checklist.md).
import { ZKTecoAdapter } from "../zkteco/index.js";

export class ESSLAdapter extends ZKTecoAdapter {
  constructor() {
    super();
    this.manufacturer = "eSSL";
    this.models = ["MB20", "MB20C", "iClock", "FaceStation"];
    this.protocolVersion = "PUSH-1.0 (eSSL)";
  }

  parseHandshake(ctx) {
    const h = super.parseHandshake(ctx);
    if (!h) return null;
    // eSSL firmware commonly reports manufacturer via options/mfr.
    return { ...h, manufacturer: "eSSL" };
  }
}
