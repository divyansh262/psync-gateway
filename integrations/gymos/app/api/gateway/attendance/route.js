// POST /api/gateway/attendance
// Receives one attendance event from the biometric gateway outbox.
// Idempotent on source_event_id so gateway retries never double-count.
import { requireGateway, unauthorized } from "../../../../lib/gatewayAuth.js";

const REQUIRED = ["source_event_id", "gym_id", "member_id", "punched_at"];

export async function POST(req) {
  const admin = requireGateway(req);
  if (!admin) return unauthorized();

  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 });
  }

  for (const key of REQUIRED) {
    if (body[key] === undefined || body[key] === null || body[key] === "") {
      return Response.json({ error: `missing ${key}` }, { status: 400 });
    }
  }

  const row = {
    source_event_id: String(body.source_event_id),
    gym_id: body.gym_id,
    branch_id: body.branch_id ?? null,
    device_id: body.device_id ?? null,
    device_serial: body.device_serial ?? null,
    member_id: body.member_id,
    device_user_id: body.device_user_id ?? null,
    punched_at: body.punched_at,
    verify_method: body.verify_method ?? null,
    received_at: new Date().toISOString(),
  };

  // ON CONFLICT do nothing; report whether this was a first delivery.
  const { error } = await admin.from("gateway_attendance_events").upsert(row, {
    onConflict: "source_event_id",
    ignoreDuplicates: true,
  });
  if (error) {
    // Unique violation => already accepted.
    if (error.code === "23505") return Response.json({ ok: true, received: 0, duplicate: true });
    return Response.json({ error: error.message }, { status: 500 });
  }

  // Mirror into the canonical attendance table when the member exists.
  // Failures here are non-fatal: the gateway only needs an ACK, and the
  // staging row above is the source of truth for retries.
  try {
    await admin.from("attendance").upsert(
      {
        org_id: row.gym_id,
        branch_id: row.branch_id,
        member_id: row.member_id,
        punched_at: row.punched_at,
        source: "biometric_gateway",
        source_event_id: row.source_event_id,
        device_serial: row.device_serial,
        verify_method: row.verify_method,
      },
      { onConflict: "source_event_id", ignoreDuplicates: true }
    );
  } catch {
    // Optional table may not exist in older GymOS schemas.
  }

  return Response.json({ ok: true, received: 1 });
}
