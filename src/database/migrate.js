// Minimal, dependency-free SQL migration runner.
// Applies *.sql files from ./migrations in lexical order exactly once, tracked
// in the gateway_migrations table. Safe to run repeatedly.
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPool } from "./pool.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = process.env.MIGRATIONS_DIR
  ? process.env.MIGRATIONS_DIR
  : join(__dirname, "..", "..", "migrations");

export async function runMigrations({ pool, logger, dir = MIGRATIONS_DIR }) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gateway_migrations (
      id BIGSERIAL PRIMARY KEY,
      filename TEXT NOT NULL UNIQUE,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const applied = new Set(
    (await pool.query("SELECT filename FROM gateway_migrations")).rows.map((r) => r.filename)
  );

  const pending = files.filter((f) => !applied.has(f));
  for (const file of pending) {
    const sql = await readFile(join(dir, file), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO gateway_migrations(filename) VALUES ($1)", [file]);
      await client.query("COMMIT");
      logger?.info({ file }, "migration applied");
    } catch (err) {
      await client.query("ROLLBACK");
      logger?.error({ file, err: err.message }, "migration failed");
      throw err;
    } finally {
      client.release();
    }
  }
  return { applied: pending, total: files.length };
}

export async function migrationStatus({ pool, dir = MIGRATIONS_DIR }) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gateway_migrations (
      id BIGSERIAL PRIMARY KEY,
      filename TEXT NOT NULL UNIQUE,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const applied = new Set(
    (await pool.query("SELECT filename FROM gateway_migrations")).rows.map((r) => r.filename)
  );
  return files.map((f) => ({ file: f, applied: applied.has(f) }));
}
