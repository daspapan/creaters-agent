/**
 * Command line: load the tracker spreadsheet's rows into the database.
 *   pnpm db:seed           (uses DATABASE_URL; safe to run more than once)
 */
import { createDb } from "../client";
import { seed } from "../seed";

const handle = createDb();
try {
  await seed(handle.db);
  console.log("Seed data loaded.");
} catch (error) {
  console.error("Seeding failed:", error);
  process.exitCode = 1;
} finally {
  await handle.close();
}
