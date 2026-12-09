// Simple in-memory fixed-window rate limiter (per process). Adequate for a
// single-container gateway; swap for Redis if horizontally scaled.
export function rateLimitPlugin(app, { config }) {
  const buckets = new Map();
  const max = config.RATE_LIMIT_MAX;
  const windowMs = config.RATE_LIMIT_WINDOW_MS;

  app.decorate("rateLimit", async (req) => {
    const key = req.ip || "unknown";
    const now = Date.now();
    let b = buckets.get(key);
    if (!b || now - b.start > windowMs) {
      b = { start: now, count: 0 };
      buckets.set(key, b);
    }
    b.count++;
    if (b.count > max) {
      req.rateLimited = true;
      return false;
    }
    return true;
  });

  // Periodic cleanup to avoid unbounded growth.
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, b] of buckets) if (now - b.start > windowMs * 2) buckets.delete(k);
  }, windowMs);
  timer.unref?.();
}
