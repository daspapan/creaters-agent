/**
 * Trend research runs: create, read, update, and turn an idea into a story.
 */

import { desc, eq, sql } from "drizzle-orm";
import type { IdeaDecision, NicheInput, ResearchResult } from "@kids/contracts";
import { ConflictError, NotFoundError, assertTransition, type ContentStatus } from "@kids/core";
import { stories, trendResearch } from "../schema";
import type { Database } from "../client";
import { recordAudit } from "./audit";
import { OUTBOX_TOPICS, enqueueOutbox } from "./outbox";

export type ResearchRun = typeof trendResearch.$inferSelect;

/**
 * Save a new research request and queue the job, in one transaction.
 * The worker picks it up through the outbox (same exactly-once path as status changes).
 */
export async function createResearch(
  db: Database,
  input: { niche: NicheInput; requestedBy: string; actorType: "creator" | "operator" },
): Promise<ResearchRun> {
  return db.transaction(async (tx) => {
    const [run] = await tx
      .insert(trendResearch)
      .values({ niche: input.niche, requestedBy: input.requestedBy, status: "queued" })
      .returning();

    await recordAudit(tx, {
      actorType: input.actorType,
      actorId: input.requestedBy,
      action: "research.requested",
      entityType: "trend_research",
      entityId: run!.id,
      after: { niche: input.niche.niche, keywords: input.niche.keywords },
    });
    await enqueueOutbox(tx, OUTBOX_TOPICS.researchRequested, { researchId: run!.id });
    return run!;
  });
}

export async function getResearch(db: Database, id: string): Promise<ResearchRun> {
  const rows = await db.select().from(trendResearch).where(eq(trendResearch.id, id)).limit(1);
  if (!rows[0]) {
    throw new NotFoundError("Research run", id);
  }
  return rows[0];
}

/** The most recent runs, newest first (for the history list on the page). */
export async function listResearch(db: Database, limit = 20): Promise<ResearchRun[]> {
  return db.select().from(trendResearch).orderBy(desc(trendResearch.createdAt)).limit(limit);
}

export async function markResearchRunning(db: Database, id: string): Promise<void> {
  await db
    .update(trendResearch)
    .set({ status: "running", updatedAt: new Date() })
    .where(eq(trendResearch.id, id));
}

export async function saveResearchResult(
  db: Database,
  id: string,
  result: ResearchResult,
  meta: { model: string; promptVersion: string },
): Promise<void> {
  await db
    .update(trendResearch)
    .set({ status: "succeeded", result, ...meta, error: null, finishedAt: new Date(), updatedAt: new Date() })
    .where(eq(trendResearch.id, id));
}

export async function markResearchFailed(db: Database, id: string, error: string): Promise<void> {
  await db
    .update(trendResearch)
    .set({ status: "failed", error, finishedAt: new Date(), updatedAt: new Date() })
    .where(eq(trendResearch.id, id));
}

/** Titles of every story we already have, so the agent does not suggest repeats. */
export async function existingStoryTitles(db: Database): Promise<string[]> {
  const rows = await db.select({ title: stories.title }).from(stories);
  return rows.map((row) => row.title);
}

/** Which status each decision leads to. */
const STATUS_FOR_DECISION: Record<IdeaDecision, ContentStatus> = {
  approve: "SCRIPTING", // goes straight on to drafting (Layer 2)
  defer: "DEFERRED", // "maybe next month"
  skip: "SKIPPED",
};

/**
 * Ananya's decision on one idea: create a story for it and move it to the
 * matching status. Deciding the same idea twice returns the first decision
 * (no duplicate stories, safe to double-click).
 */
export async function decideIdea(
  db: Database,
  input: { researchId: string; index: number; decision: IdeaDecision; userId: string },
): Promise<{ storyId: string; decision: IdeaDecision; alreadyDecided: boolean }> {
  return db.transaction(async (tx) => {
    // Lock the run so two clicks cannot both create a story.
    const rows = await tx
      .select()
      .from(trendResearch)
      .where(eq(trendResearch.id, input.researchId))
      .for("update");
    const run = rows[0];
    if (!run) {
      throw new NotFoundError("Research run", input.researchId);
    }
    const result = run.result as ResearchResult | null;
    if (run.status !== "succeeded" || !result) {
      throw new ConflictError("This research run has no results yet.");
    }
    const idea = result.ideas[input.index];
    if (!idea) {
      throw new NotFoundError("Idea", `${input.researchId}#${input.index}`);
    }

    const previous = result.decisions?.[String(input.index)];
    if (previous) {
      return { ...previous, alreadyDecided: true };
    }

    // Check both moves against the state machine before writing anything:
    // the system files the idea (IDEA -> PENDING_REVIEW), then Ananya decides.
    const target = STATUS_FOR_DECISION[input.decision];
    const filed = assertTransition("IDEA", "PENDING_REVIEW", "system");
    const decided = assertTransition("PENDING_REVIEW", target, "creator");

    const storyId = await nextStoryId(tx as unknown as Database);
    await tx.insert(stories).values({
      id: storyId,
      title: idea.title,
      ageGroup: idea.ageGroup,
      moral: idea.moral,
      language: idea.language,
      status: target,
      researchId: run.id,
      version: 1,
    });

    await recordAudit(tx, {
      actorType: "system",
      actorId: "research",
      action: "story.created_from_research",
      entityType: "story",
      entityId: storyId,
      after: { researchId: run.id, ideaIndex: input.index, title: idea.title, reason: filed.description },
    });
    await recordAudit(tx, {
      actorType: "creator",
      actorId: input.userId,
      action: "story.transition",
      entityType: "story",
      entityId: storyId,
      before: { status: "PENDING_REVIEW" },
      after: { status: target, reason: decided.description },
    });
    await enqueueOutbox(tx, OUTBOX_TOPICS.storyStatusChanged, {
      storyId,
      from: "PENDING_REVIEW",
      to: target,
      version: 1,
    });

    const decisions = {
      ...(result.decisions ?? {}),
      [String(input.index)]: { decision: input.decision, storyId },
    };
    await tx
      .update(trendResearch)
      .set({ result: { ...result, decisions }, updatedAt: new Date() })
      .where(eq(trendResearch.id, run.id));

    return { storyId, decision: input.decision, alreadyDecided: false };
  });
}

/**
 * Next story id in the tracker's style: ST-001, ST-002... ST-1000.
 * An advisory lock makes concurrent callers wait, so two stories never get the same id.
 */
async function nextStoryId(tx: Database): Promise<string> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('story-id'))`);
  const result = await tx.execute(
    sql`SELECT COALESCE(MAX(CAST(SUBSTRING(id FROM 4) AS INTEGER)), 0) AS max FROM story WHERE id ~ '^ST-[0-9]+$'`,
  );
  const max = Number((result.rows[0] as { max: number | string }).max);
  return `ST-${String(max + 1).padStart(3, "0")}`;
}
