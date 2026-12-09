// PostgreSQL connection pool for the gateway's OWN database (self-hosted Supabase Postgres).
// This is intentionally separate from the GymOS Supabase database.
import pg from "pg";
import { metrics } from "../metrics/registry.js";

export function createPool(config, logger) {
  const needsSsl =
    config.PG_SSL || /sslmode=(require|verify-ca|verify-full)/i.test(config.DATABASE_URL || "");
  const pool = new pg.Pool({
    connectionString: config.DATABASE_URL,
    max: config.PG_POOL_MAX,
    idleTimeoutMillis: config.PG_IDLE_MS,
    connectionTimeoutMillis: config.PG_CONN_TIMEOUT_MS,
    ssl: needsSsl ? { rejectUnauthorized: Boolean(config.PG_SSL_REJECT_UNAUTHORIZED) } : undefined,
  });

  pool.on("error", (err) => {
    metrics.dbUp.set(0);
    logger.error({ err }, "postgres pool error");
  });

  // Instrument query timing at the pool level (covers all pool.query callers).
  const baseQuery = pool.query.bind(pool);
  pool.query = async (a, b) => {
    const start = process.hrtime.bigint();
    const op = typeof a === "string" ? a.trim().split(/\s+/)[0].toUpperCase() : "QUERY";
    try {
      const res = await baseQuery(a, b);
      metrics.dbUp.set(1);
      return res;
    } catch (err) {
      metrics.dbUp.set(0);
      throw err;
    } finally {
      const secs = Number(process.hrtime.bigint() - start) / 1e9;
      metrics.dbQueryDuration.observe({ op }, secs);
    }
  };

  return pool;
}

export async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
