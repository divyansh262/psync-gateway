// POST /api/gateway/devices/status
// Best-effort notify from the gateway when a device changes state
// (ACTIVE / OFFLINE / ERROR / DISABLED). Never fails the caller.
import { requireGateway, unauthorized } from "../../../../../lib/gatewayAuth.js";

export async function POST(req) {
  const admin = requireGateway(req);
  if (!admin) return unauthorized();

  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 });
  }

  if (!body.device_id && !body.serial_number) {
    return Response.json({ error: "device_id or serial_number required" }, { status: 400 });
  }

  const row = {
    device_id: body.device_id ?? null,
    serial_number: body.serial_number ?? null,
    gym_id: body.gym_id ?? null,
    status: body.status ?? "UNKNOWN",
    last_seen_at: body.last_seen_at ?? new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const { error } = await admin.from("gateway_devices").upsert(row, {
    onConflict: row.device_id ? "device_id" : "serial_number",
  });
  if (error) {
    // Device-status mirror is optional; ACK anyway so the gateway can continue.
    return Response.json({ ok: true, stored: false });
  }
  return Response.json({ ok: true, stored: true });
}
