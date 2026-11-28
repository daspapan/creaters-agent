/**
 * Story queries and the one function allowed to change a story's status.
 */

import { asc, eq } from "drizzle-orm";
import { type Actor, type ContentStatus, ConflictError, NotFoundError, assertTransition } from "@kids/core";
import { stories } from "../schema";
import type { Database } from "../client";
import { recordAudit } from "./audit";
import { OUTBOX_TOPICS, enqueueOutbox } from "./outbox";

export type Story = typeof stories.$inferSelect;

export async function listStories(db: Database): Promise<Story[]> {
  return db.select().from(stories).orderBy(asc(stories.id));
}

export async function getStory(db: Database, id: string): Promise<Story> {
  const rows = await db.select().from(stories).where(eq(stories.id, id)).limit(1);
  const story = rows[0];
  if (!story) {
    throw new NotFoundError("Story", id);
  }
  return story;
}

export interface TransitionInput {
  storyId: string;
  to: ContentStatus;
  actor: Actor;
  /** User id for creator/operator, worker name for system. Stored in the audit log. */
  actorId: string;
  /**
   * The version the caller last saw. If someone else changed the story since,
   * the transition is refused with a ConflictError (two browser tabs, test P2-T12).
   * Leave undefined for workers, which always act on the latest row.
   */
  expectedVersion?: number;
  /** Optional note, e.g. Ananya's regeneration request. Stored in the audit log. */
  note?: string;
}

/**
 * Move a story to a new status.
 *
 * Everything happens in ONE transaction, so either all of it is saved or none:
 *   1. lock the story row (SELECT ... FOR UPDATE) so two requests cannot race
 *   2. check the move against the state machine (throws if not allowed)
 *   3. check the optimistic-lock version
 *   4. update status and bump version
 *   5. write the audit row
 *   6. write an outbox event so workers react (e.g. SCRIPTING starts drafting)
 */
export async function transitionStory(db: Database, input: TransitionInput): Promise<Story> {
  return db.transaction(async (tx) => {
    // 1. Lock the row until the transaction ends.
    const rows = await tx.select().from(stories).where(eq(stories.id, input.storyId)).for("update");
    const current = rows[0];
    if (!current) {
      throw new NotFoundError("Story", input.storyId);
    }

    // 2. Did someone else change it since the caller loaded it?
    //    Checked before the state machine: if the caller's view is stale, "reload"
    //    is a more useful answer than "that move is not allowed".
    if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) {
      throw new ConflictError(
        `Story ${current.id} was changed by someone else (version ${current.version}, you had ${input.expectedVersion}). Reload and try again.`,
      );
    }

    // 3. Is this move allowed for this actor?
    const rule = assertTransition(current.status, input.to, input.actor);

    // 4. Apply the change.
    const updatedRows = await tx
      .update(stories)
      .set({ status: input.to, version: current.version + 1, updatedAt: new Date() })
      .where(eq(stories.id, current.id))
      .returning();
    const updated = updatedRows[0]!; // the row is locked, so the update always hits it

    // 5. Audit.
    await recordAudit(tx, {
      actorType: input.actor,
      actorId: input.actorId,
      action: "story.transition",
      entityType: "story",
      entityId: current.id,
      before: { status: current.status, version: current.version },
      after: { status: updated.status, version: updated.version, reason: rule.description, note: input.note },
    });

    // 6. Tell the workers.
    await enqueueOutbox(tx, OUTBOX_TOPICS.storyStatusChanged, {
      storyId: current.id,
      from: current.status,
      to: updated.status,
      version: updated.version,
    });

    return updated;
  });
}
