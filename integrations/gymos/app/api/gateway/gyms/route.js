// GET /api/gateway/gyms?gym_id=..&branch_id=..
// Confirms a gym (and optionally a branch) exists and is claimable.
import { requireGateway, unauthorized } from "../../../../lib/gatewayAuth.js";

export async function GET(req) {
  const admin = requireGateway(req);
  if (!admin) return unauthorized();

  const { searchParams } = new URL(req.url);
  const gymId = searchParams.get("gym_id");
  const branchId = searchParams.get("branch_id");
  if (!gymId) return Response.json({ ok: false, error: "gym_id required" }, { status: 400 });

  const { data: gym, error } = await admin
    .from("gyms")
    .select("id, name, status, branches:branches(id, name, status)")
    .eq("id", gymId)
    .maybeSingle();

  if (error) {
    return Response.json({ ok: false, error: error.message }, { status: 500 });
  }
  if (!gym || gym.status === "archived") {
    return Response.json({ ok: false });
  }

  let branch = null;
  if (branchId) {
    branch = (gym.branches || []).find((b) => b.id === branchId) || null;
    if (!branch || branch.status === "archived") {
      return Response.json({ ok: false });
    }
  }

  return Response.json({
    ok: true,
    gym: { id: gym.id, name: gym.name, branches: gym.branches || [] },
    branch,
  });
}
