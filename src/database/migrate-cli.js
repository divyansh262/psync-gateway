// CLI wrapper so `npm run migrate` resolves to a stable path.
import { runMigrations, migrationStatus } from "./migrate.js";
import { createPool } from "./pool.js";
import { loadConfig } from "../config/index.js";
import { createLogger } from "../logging/logger.js";

async function main() {
  const cmd = process.argv[2] || "up";
  const config = loadConfig();
  const logger = createLogger({ level: config.LOG_LEVEL, isProd: config.isProd });
  const pool = createPool(config, logger);
  try {
    if (cmd === "status") {
      const rows = await migrationStatus({ pool });
      for (const r of rows) console.log(`${r.applied ? "[x]" : "[ ]"} ${r.file}`);
    } else {
      const res = await runMigrations({ pool, logger });
      console.log(`Migrations applied: ${res.applied.length} (of ${res.total})`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
