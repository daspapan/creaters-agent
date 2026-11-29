/**
 * Apply all pending SQL migrations from packages/db/migrations.
 *
 * Command line: pnpm db:migrate (see src/cli/migrate.ts)
 *
 * Safe to run many times: Drizzle records applied migrations in the
 * "drizzle.__drizzle_migrations" table and skips them next time.
 */

import { migrate } from "drizzle-orm/node-postgres/migrator";
import { repoPath } from "@kids/core";
import type { Database } from "./client";

/** Folder with the .sql files. Found from the repo root, so it also works when bundled. */
export const MIGRATIONS_FOLDER = repoPath("packages/db/migrations");

export async function runMigrations(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}
