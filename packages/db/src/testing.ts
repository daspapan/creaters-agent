/**
 * Helpers for integration tests that need a real Postgres.
 *
 * They use TEST_DATABASE_URL (default: a local "kids_test" database) and wipe
 * it completely before each test file. NEVER point TEST_DATABASE_URL at your
 * real database.
 */

import { sql } from "drizzle-orm";
import { createDb, type DbHandle } from "./client";
import { runMigrations } from "./migrate";

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://kids:kids@localhost:5432/kids_test";

/** Drop everything, run all migrations, and return a fresh connection. */
export async function freshTestDb(): Promise<DbHandle> {
  if (!TEST_DATABASE_URL.includes("test")) {
    throw new Error(`Refusing to wipe a database whose URL does not contain "test": ${TEST_DATABASE_URL}`);
  }

  const handle = createDb(TEST_DATABASE_URL);

  // DROP SCHEMA does not fire row triggers, so the append-only audit table is no obstacle here.
  await handle.db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
  await handle.db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  await handle.db.execute(sql`CREATE SCHEMA public`);

  await runMigrations(handle.db);
  return handle;
}
