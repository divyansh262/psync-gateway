// Process entry point. Loads config, runs migrations, starts the gateway, and
// installs signal handlers for graceful shutdown.
import { buildApp } from "./app.js";
import { runMigrations } from "../database/migrate.js";

async function main() {
  const app = await buildApp();

  // Apply migrations before serving traffic.
  try {
    const res = await runMigrations({ pool: app.pool, logger: app.logger });
    if (res.applied.length) app.logger.info({ applied: res.applied }, "migrations applied at startup");
  } catch (err) {
    app.logger.error({ err: err.message }, "startup migrations failed");
    await app.stop();
    process.exit(1);
  }

  await app.start();

  const shutdown = async (signal) => {
    app.logger.info({ signal }, "shutting down");
    try {
      await app.stop();
      process.exit(0);
    } catch (err) {
      app.logger.error({ err: err.message }, "error during shutdown");
      process.exit(1);
    }
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("unhandledRejection", (reason) => {
    app.logger.error({ reason: String(reason) }, "unhandledRejection");
  });
}

main().catch((err) => {
  console.error("fatal:", err);
  process.exit(1);
});
