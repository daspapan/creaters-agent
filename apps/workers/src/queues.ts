/**
 * Queue names and the shared Redis connection settings.
 *
 * One queue per kind of work. Each queue has its own worker and its own
 * concurrency, so a slow render never blocks a quick status update.
 */

import { Queue, type ConnectionOptions } from "bullmq";
import { Redis } from "ioredis";

export const QUEUE_NAMES = {
  /** Events copied from the Postgres outbox (story status changes...). */
  storyEvents: "story-events",
  /** Trend research runs started from the dashboard's "Research trends" button. */
  research: "research",
  /** Send render jobs to the Windows gateway. Retries while the Vivobook is offline. */
  renderDispatch: "render-dispatch",
  /** Small scheduled jobs: heartbeat, gateway health check. */
  maintenance: "maintenance",
} as const;

/**
 * One Redis client shared by all queues and workers in this process.
 * BullMQ makes its own extra connections from it where it needs them.
 */
export function redisConnection(url = process.env.REDIS_URL ?? "redis://localhost:6379"): ConnectionOptions {
  // maxRetriesPerRequest: null is required by BullMQ workers (they block on Redis).
  return new Redis(url, { maxRetriesPerRequest: null });
}

export function createQueues(connection: ConnectionOptions) {
  return {
    storyEvents: new Queue(QUEUE_NAMES.storyEvents, { connection }),
    research: new Queue(QUEUE_NAMES.research, { connection }),
    renderDispatch: new Queue(QUEUE_NAMES.renderDispatch, { connection }),
    maintenance: new Queue(QUEUE_NAMES.maintenance, { connection }),
  };
}

export type Queues = ReturnType<typeof createQueues>;
