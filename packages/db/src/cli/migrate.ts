/**
 * Command line: apply pending migrations.
 *   pnpm db:migrate        (uses DATABASE_URL)
 *
 * Kept in its own file so that importing @kids/db never runs anything by itself.
 */
import { createDb } from "../client";
import { runMigrations } from "../migrate";

const handle = createDb();
try {
  await runMigrations(handle.db);
  console.log("Migrations applied.");
} catch (error) {
  console.error("Migration failed:", error);
  process.exitCode = 1;
} finally {
  await handle.close();
}
