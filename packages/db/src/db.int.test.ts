/**
 * Integration tests for the database package. Needs Postgres with pgvector.
 *
 * Covers: P0-T03 (migrations), P0-T04 (seed), P0-T11 (append-only audit),
 *         P0-T05 at the database level, and P2-T12 (optimistic locking).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { ConflictError, ForbiddenTransitionError, InvalidTransitionError } from "@kids/core";
import type { DbHandle } from "./client";
import { runMigrations } from "./migrate";
import { auditEvents, brands, metricSnapshots, outbox, posts, stories } from "./schema";
import { seed } from "./seed";
import { getStory, transitionStory } from "./repositories/stories";
import { freshTestDb } from "./testing";

let handle: DbHandle;

beforeAll(async () => {
  handle = await freshTestDb();
  await seed(handle.db);
});

afterAll(async () => {
  await handle.close();
});

describe("migrations (P0-T03)", () => {
  it("re-running migrations on an up-to-date database is a no-op", async () => {
    await expect(runMigrations(handle.db)).resolves.toBeUndefined();
  });

  it("pgvector is installed", async () => {
    const result = await handle.db.execute(sql`SELECT extname FROM pg_extension WHERE extname = 'vector'`);
    expect(result.rows).toHaveLength(1);
  });
});

describe("seed from the tracker (P0-T04)", () => {
  it("loads the tracker rows", async () => {
    expect(await handle.db.$count(stories)).toBe(6);
    expect(await handle.db.$count(posts)).toBe(5);
    expect(await handle.db.$count(metricSnapshots)).toBe(3);
    expect(await handle.db.$count(brands)).toBe(6);
  });

  it("keeps field values from the sheets", async () => {
    const story = await getStory(handle.db, "ST-004");
    expect(story.title).toBe("Bunny's Big Rainy Day Adventure");
    expect(story.ageGroup).toBe("3-5");
    expect(story.status).toBe("IN_REVISION");

    const [post] = await handle.db.select().from(posts).where(eq(posts.id, "PUB-001"));
    expect(post?.hashtagCount).toBe(28);
    // 18:00 IST on 3 Dec 2026
    expect(post?.scheduledAt?.toISOString()).toBe("2026-12-03T12:30:00.000Z");
  });

  it("stores engagement with the single documented formula (P4-T18)", async () => {
    const [metric] = await handle.db
      .select()
      .from(metricSnapshots)
      .where(eq(metricSnapshots.postId, "PUB-001"));
    expect(metric?.engagementRate).toBe(9);
  });

  it("is idempotent: seeding twice adds nothing", async () => {
    await seed(handle.db);
    expect(await handle.db.$count(stories)).toBe(6);
    expect(await handle.db.$count(metricSnapshots)).toBe(3);
  });
});

describe("transitionStory", () => {
  it("applies an allowed move, bumps the version, writes audit + outbox in one go", async () => {
    const before = await getStory(handle.db, "ST-006"); // PENDING_REVIEW
    const auditBefore = await handle.db.$count(auditEvents);
    const outboxBefore = await handle.db.$count(outbox);

    const updated = await transitionStory(handle.db, {
      storyId: "ST-006",
      to: "SCRIPTING",
      actor: "creator",
      actorId: "test-creator",
      expectedVersion: before.version,
    });

    expect(updated.status).toBe("SCRIPTING");
    expect(updated.version).toBe(before.version + 1);
    expect(await handle.db.$count(auditEvents)).toBe(auditBefore + 1);
    expect(await handle.db.$count(outbox)).toBe(outboxBefore + 1);
  });

  it("refuses a move that is not in the table and changes nothing", async () => {
    const auditBefore = await handle.db.$count(auditEvents);
    await expect(
      transitionStory(handle.db, { storyId: "ST-005", to: "PUBLISHED", actor: "system", actorId: "w" }),
    ).rejects.toThrow(InvalidTransitionError);
    expect((await getStory(handle.db, "ST-005")).status).toBe("DRAFT_REVIEW");
    expect(await handle.db.$count(auditEvents)).toBe(auditBefore);
  });

  it("refuses an operator trying to do a creator-only move", async () => {
    await expect(
      transitionStory(handle.db, { storyId: "ST-005", to: "PRODUCTION", actor: "operator", actorId: "op" }),
    ).rejects.toThrow(ForbiddenTransitionError);
  });

  it("refuses a stale version, like a second browser tab (P2-T12)", async () => {
    const story = await getStory(handle.db, "ST-005");
    await transitionStory(handle.db, {
      storyId: "ST-005",
      to: "IN_REVISION",
      actor: "creator",
      actorId: "tab-1",
      expectedVersion: story.version,
    });
    await expect(
      transitionStory(handle.db, {
        storyId: "ST-005",
        to: "SKIPPED",
        actor: "creator",
        actorId: "tab-2",
        expectedVersion: story.version, // stale
      }),
    ).rejects.toThrow(ConflictError);
  });

  it("serialises concurrent transitions on the same story (row lock)", async () => {
    // Both try PENDING_REVIEW -> something. Only one can win; the other sees the new status.
    await handle.db.insert(stories).values({ id: "ST-900", title: "Race", status: "PENDING_REVIEW" });
    const results = await Promise.allSettled([
      transitionStory(handle.db, { storyId: "ST-900", to: "SCRIPTING", actor: "creator", actorId: "a" }),
      transitionStory(handle.db, { storyId: "ST-900", to: "SKIPPED", actor: "creator", actorId: "b" }),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    expect(fulfilled).toHaveLength(1);
  });
});

describe("append-only audit log (P0-T11)", () => {
  /**
   * Drizzle wraps database errors in its own "Failed query" error and keeps the
   * original Postgres error in `cause`. This helper returns that original message.
   */
  async function postgresErrorOf(work: () => Promise<unknown>): Promise<string> {
    try {
      await work();
    } catch (error) {
      const cause = (error as { cause?: { message?: string } }).cause;
      return cause?.message ?? (error as Error).message;
    }
    throw new Error("expected the query to fail, but it succeeded");
  }

  it("rejects UPDATE", async () => {
    const message = await postgresErrorOf(() => handle.db.update(auditEvents).set({ action: "tampered" }));
    expect(message).toMatch(/append-only/);
  });

  it("rejects DELETE", async () => {
    const message = await postgresErrorOf(() => handle.db.delete(auditEvents));
    expect(message).toMatch(/append-only/);
  });

  it("rejects TRUNCATE", async () => {
    const message = await postgresErrorOf(() => handle.db.execute(sql`TRUNCATE audit_event`));
    expect(message).toMatch(/append-only/);
  });
});
