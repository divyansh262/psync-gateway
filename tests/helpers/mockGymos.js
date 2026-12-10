// A tiny mock of the additive GymOS gateway API, used only in tests.
// Implements the exact contract the gateway client expects.
import Fastify from "fastify";

export async function startMockGymos({ port = 0 } = {}) {
  const app = Fastify({ logger: false });
  const state = {
    gyms: new Map(), // gym_id -> { name, branches:[] }
    members: [], // { id, member_code, full_name, branch_id, org_id }
    attendance: [], // received events
    received: [],
    failNext: 0,
  };

  app.addHook("preHandler", async (req) => {
    if (req.headers["x-gateway-secret"] !== "test-secret") {
      const err = new Error("bad secret");
      err.statusCode = 401;
      throw err;
    }
  });

  app.get("/api/gateway/gyms", async (req) => {
    const gym = state.gyms.get(req.query.gym_id);
    if (!gym) return { ok: false };
    return { ok: true, gym };
  });

  app.get("/api/gateway/members", async (req) => {
    return { members: state.members.filter((m) => m.org_id === req.query.gym_id) };
  });

  app.get("/api/gateway/members/resolve", async (req) => {
    const pin = String(req.query.pin || "").trim();
    const m = state.members.find(
      (x) =>
        x.org_id === req.query.gym_id &&
        (String(x.biometric_pin || "") === pin || String(x.member_code || "").toLowerCase() === pin.toLowerCase())
    );
    return m ? { ok: true, member: m } : { ok: false, reason: "not_found" };
  });

  app.post("/api/gateway/attendance", async (req, reply) => {
    if (state.failNext > 0) {
      state.failNext--;
      return reply.code(503).send({ error: "gymos down" });
    }
    state.attendance.push(req.body);
    return { ok: true, received: state.attendance.length };
  });

  app.post("/api/gateway/devices/status", async () => ({ ok: true }));

  await app.listen({ port, host: "127.0.0.1" });
  const addr = app.server.address();
  return {
    app,
    state,
    base: `http://127.0.0.1:${addr.port}`,
    async close() { await app.close(); },
  };
}
