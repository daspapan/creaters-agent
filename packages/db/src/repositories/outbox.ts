/**
 * Transactional outbox helpers. See the comment on the `outbox` table in schema.ts.
 */

import { asc, inArray, isNull } from "drizzle-orm";
import { outbox } from "../schema";
import type { Database } from "../client";

type Executor = Pick<Database, "insert">;

/** Topics the relay knows how to turn into BullMQ jobs. */
export const OUTBOX_TOPICS = {
  storyStatusChanged: "story.status_changed",
  researchRequested: "research.requested",
} as const;

export type OutboxTopic = (typeof OUTBOX_TOPICS)[keyof typeof OUTBOX_TOPICS];

/** Add an event. Call inside the same transaction as the change that caused it. */
export async function enqueueOutbox(executor: Executor, topic: OutboxTopic, payload: object): Promise<void> {
  await executor.insert(outbox).values({ topic, payload });
}

/** Oldest events that have not been handed to BullMQ yet. */
export async function fetchUnpublished(db: Database, limit = 50) {
  return db.select().from(outbox).where(isNull(outbox.publishedAt)).orderBy(asc(outbox.id)).limit(limit);
}

/** Mark events as handed over. */
export async function markPublished(db: Database, ids: number[]): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  await db.update(outbox).set({ publishedAt: new Date() }).where(inArray(outbox.id, ids));
}
