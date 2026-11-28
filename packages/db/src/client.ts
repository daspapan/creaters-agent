/**
 * Database connection.
 *
 * `createDb()` returns both the Drizzle `db` (for queries) and the raw `pool`
 * (so the caller can close it on shutdown). Each service creates one at start-up
 * and passes it down; nothing in this package keeps a global connection.
 */

import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

export interface DbHandle {
  db: Database;
  pool: pg.Pool;
  close: () => Promise<void>;
}

export function createDb(databaseUrl = process.env.DATABASE_URL): DbHandle {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
  }

  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10, // plenty for one creator; keeps Postgres memory low on a 16 GB Mac
  });

  const db = drizzle(pool, { schema });

  return {
    db,
    pool,
    close: () => pool.end(),
  };
}
