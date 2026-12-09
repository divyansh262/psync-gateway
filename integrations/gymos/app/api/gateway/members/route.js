// GET /api/gateway/members?gym_id=..&branch_id=..
// Member directory for device-user mapping. Returns only the fields the
// gateway needs; never leaks contact info or auth data.
import { requireGateway, unauthorized } from "../../../../lib/gatewayAuth.js";

export async function GET(req) {
  const admin = requireGateway(req);
  if (!admin) return unauthorized();

  const { searchParams } = new URL(req.url);
  const gymId = searchParams.get("gym_id");
  const branchId = searchParams.get("branch_id");
  if (!gymId) return Response.json({ members: [] });

  let query = admin
    .from("members")
    .select("id, member_code, full_name, branch_id, org_id")
    .eq("org_id", gymId)
    .eq("status", "active")
    .limit(10000);

  if (branchId) query = query.eq("branch_id", branchId);

  const { data, error } = await query;
  if (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
  return Response.json({ members: data || [] });
}
