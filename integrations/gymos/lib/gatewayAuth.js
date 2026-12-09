// Shared auth + Supabase client for gateway-facing GymOS routes.
// The biometric gateway authenticates with a shared secret (x-gateway-secret);
// these routes are never exposed to end users.
import { createClient } from "@supabase/supabase-js";

const SECRET = process.env.GATEWAY_SHARED_SECRET;

export function unauthorized() {
  return Response.json({ error: "unauthorized" }, { status: 401 });
}

export function checkGatewaySecret(req) {
  if (!SECRET) return false;
  const provided = req.headers.get("x-gateway-secret");
  // Constant-time-ish compare for short secrets.
  if (!provided || provided.length !== SECRET.length) return false;
  let diff = 0;
  for (let i = 0; i < SECRET.length; i++) {
    diff |= provided.charCodeAt(i) ^ SECRET.charCodeAt(i);
  }
  return diff === 0;
}

export function requireGateway(req) {
  if (!checkGatewaySecret(req)) return null;
  return getAdmin();
}

export function getAdmin() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
  }
  return createClient(url, key, { auth: { persistSession: false } });
}
