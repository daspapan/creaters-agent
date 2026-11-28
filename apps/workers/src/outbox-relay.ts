/**
 * Outbox relay: copies events from the Postgres `outbox` table into BullMQ.
 *
 * Why not add to BullMQ directly from the API? Because the database commit and
 * the Redis write are two separate systems. If the API crashed between them we
 * would either lose the job or run it for a change that was rolled back.
 * With the outbox, the event is part of the same database transaction as the
 * change, and this relay delivers it afterwards.
 *
 * Exactly-once delivery: each BullMQ job gets jobId = "outbox-<id>". BullMQ
 * ignores a second add with the same jobId, so if the relay crashes after adding
 * but before marking the row, the retry does not create a duplicate (test P2-T01).
 */

import type { Queue } from "bullmq";
import { fetchUnpublished, markPublished, type Database } from "@kids/db";
import type { Logger } from "@kids/telemetry";

export interface RelayDeps {
  db: Database;
  /** Map from outbox topic to the queue that handles it. */
  queuesByTopic: Record<string, Queue>;
  log: Logger;
}

/** Move one batch. Returns how many events were relayed. */
export async function relayOnce(deps: RelayDeps): Promise<number> {
  const events = await fetchUnpublished(deps.db);
  if (events.length === 0) {
    return 0;
  }

  const delivered: number[] = [];
  for (const event of events) {
    const queue = deps.queuesByTopic[event.topic];
    if (!queue) {
      // Unknown topic: leave it in the outbox and shout, rather than dropping it silently.
      deps.log.error({ outbox_id: event.id, topic: event.topic }, "no queue for outbox topic");
      continue;
    }
    await queue.add(event.topic, event.payload, {
      jobId: `outbox-${event.id}`,
      attempts: 5,
      backoff: { type: "exponential", delay: 2_000 },
      removeOnComplete: 1_000,
    });
    delivered.push(event.id);
  }

  await markPublished(deps.db, delivered);
  return delivered.length;
}

/**
 * Run `relayOnce` every `intervalMs` until `stop()` is called.
 * Polling every second is plenty for one creator and very cheap for Postgres.
 */
export function startRelayLoop(deps: RelayDeps, intervalMs = 1_000): { stop: () => Promise<void> } {
  let running = true;
  let current: Promise<void> = Promise.resolve();

  const tick = async () => {
    while (running) {
      try {
        const count = await relayOnce(deps);
        if (count > 0) {
          deps.log.debug({ count }, "outbox events relayed");
        }
      } catch (error) {
        deps.log.error({ err: error }, "outbox relay failed; will retry");
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  };

  current = tick();
  return {
    stop: async () => {
      running = false;
      await current;
    },
  };
}
