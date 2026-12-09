// Request correlation id. Uses an inbound id if present, else generates one.
import { randomUUID } from "node:crypto";

export function requestIdPlugin(app) {
  app.addHook("onRequest", async (req) => {
    const inbound = req.headers["x-request-id"];
    req.id = typeof inbound === "string" && inbound.length <= 128 ? inbound : randomUUID();
    req.headers["x-request-id"] = req.id;
  });
  app.addHook("onSend", async (req, reply, payload) => {
    reply.header("x-request-id", req.id);
    return payload;
  });
}
