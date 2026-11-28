/**
 * Outbox relay against real Postgres and Redis (P2-T01).
 * Needs REDIS_URL (default redis://localhost:6379).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Queue } from "bullmq";
import { sql } from "drizzle-orm";
import { OUTBOX_TOPICS, seed, transitionStory, type DbHandle } from "@kids/db";
import { freshTestDb } from "@kids/db/src/testing";
import { createLogger } from "@kids/telemetry";
import { redisConnection } from "./queues";
import { relayOnce } from "./outbox-relay";

let handle: DbHandle;
let queue: Queue;
const connection = redisConnection();
const log = createLogger("test");

beforeAll(async () => {
  handle = await freshTestDb();
  await seed(handle.db);
  queue = new Queue(`test-story-events-${Date.now()}`, { connection });
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  await (connection as { quit: () => Promise<unknown> }).quit();
  await handle.close();
});

describe("outbox relay", () => {
  it("delivers a status change to BullMQ exactly once, even if the relay crashes mid-way", async () => {
    await transitionStory(handle.db, { storyId: "ST-006", to: "SCRIPTING", actor: "creator", actorId: "t" });

    const deps = { db: handle.db, queuesByTopic: { [OUTBOX_TOPICS.storyStatusChanged]: queue }, log };
    expect(await relayOnce(deps)).toBe(1);

    // Simulate a crash after queue.add() but before markPublished(): un-mark the row and relay again.
    await handle.db.execute(sql`UPDATE outbox SET published_at = NULL`);
    expect(await relayOnce(deps)).toBe(1);

    // Still exactly one job, because jobId = outbox-<id>.
    const jobs = await queue.getJobs(["waiting", "delayed", "active", "completed"]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.data).toMatchObject({ storyId: "ST-006", from: "PENDING_REVIEW", to: "SCRIPTING" });
  });

  it("leaves events with an unknown topic in the outbox instead of dropping them", async () => {
    await handle.db.execute(sql`INSERT INTO outbox (topic, payload) VALUES ('mystery.topic', '{}'::jsonb)`);
    const deps = { db: handle.db, queuesByTopic: {}, log };
    expect(await relayOnce(deps)).toBe(0);
    const left = await handle.db.execute(
      sql`SELECT count(*)::int AS n FROM outbox WHERE published_at IS NULL`,
    );
    expect((left.rows[0] as { n: number }).n).toBe(1);
  });
});
