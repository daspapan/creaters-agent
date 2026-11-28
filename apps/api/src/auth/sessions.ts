/**
 * Login sessions stored in Postgres.
 *
 * The browser keeps a random token in an http-only cookie. The database keeps
 * only sha256(token), so a stolen database backup cannot be used to log in.
 */

import { randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { sha256Hex, type Clock } from "@kids/core";
import { sessions, users, type Database } from "@kids/db";

export const SESSION_COOKIE = "kids_session";

/** What the rest of the API knows about the signed-in person. */
export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: "creator" | "operator";
}

/** Create a session and return the raw token (to put in the cookie). */
export async function createSession(
  db: Database,
  userId: string,
  ttlHours: number,
  clock: Clock,
): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(clock.now().getTime() + ttlHours * 3_600_000);
  await db.insert(sessions).values({ id: sha256Hex(token), userId, expiresAt });
  return token;
}

/** Find the user for a token, or null if the token is unknown or expired. */
export async function findSessionUser(
  db: Database,
  token: string,
  clock: Clock,
): Promise<SessionUser | null> {
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sha256Hex(token)), gt(sessions.expiresAt, clock.now())))
    .limit(1);

  return rows[0] ?? null;
}

export async function deleteSession(db: Database, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, sha256Hex(token)));
}
