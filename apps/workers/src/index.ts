/**
 * Workers entry point (MacBook).
 *
 * Starts:
 *   - the outbox relay (Postgres -> BullMQ)
 *   - a worker per queue
 *   - two scheduled maintenance jobs:
 *       heartbeat       every minute; proves logs, traces and metrics flow end to end (P0-T09)
 *       gateway-health  every 30 s; checks the Windows render gateway and alerts if it is down
 */

import { startTelemetry } from "@kids/telemetry";

const stopTelemetry = startTelemetry("workers");

const { Worker } = await import("bullmq");
const { createDb } = await import("@kids/db");
const { OUTBOX_TOPICS } = await import("@kids/db");
const { createLogger, withSpan, counter, histogramSeconds, upDownCounter, METRICS } =
  await import("@kids/telemetry");
const { QUEUE_NAMES, createQueues, redisConnection } = await import("./queues");
const { startRelayLoop } = await import("./outbox-relay");
const { createNtfyNotifier } = await import("./notify");
const { GatewayClient } = await import("./render/gateway-client");
const { dispatchRender } = await import("./render/dispatch");
const { runResearch } = await import("./research/run-research");
const { OllamaClient } = await import("@kids/llm");

const log = createLogger("workers");
const database = createDb();
const connection = redisConnection();
const queues = createQueues(connection);
const notifier = createNtfyNotifier(log);
const gateway = new GatewayClient({
  baseUrl: process.env.COMFY_GATEWAY_URL ?? "http://vivobook.local:7860",
  token: process.env.COMFY_GATEWAY_TOKEN ?? "",
});

const llm = new OllamaClient();

const jobDuration = histogramSeconds(METRICS.jobDuration, "Time spent per job");
const jobFailures = counter(METRICS.jobFailures, "Failed jobs");
const gatewayUp = upDownCounter(METRICS.renderGatewayUp, "1 when the render gateway answers /healthz");

/** Wrap every job: span + duration metric + failure counter + structured logs. */
function instrumented<T>(
  queue: string,
  handler: (job: { name: string; data: T; attemptsMade: number }) => Promise<void>,
) {
  return async (job: { name: string; data: T; attemptsMade: number; id?: string }) => {
    const started = performance.now();
    try {
      await withSpan(`job.${queue}.${job.name}`, { queue, "job.id": job.id ?? "" }, () => handler(job));
    } catch (error) {
      jobFailures.add(1, { queue, reason: (error as Error).name });
      throw error;
    } finally {
      jobDuration.record((performance.now() - started) / 1000, { queue, job_name: job.name });
    }
  };
}

// --- Outbox relay --------------------------------------------------------------
const relay = startRelayLoop({
  db: database.db,
  queuesByTopic: {
    [OUTBOX_TOPICS.storyStatusChanged]: queues.storyEvents,
    [OUTBOX_TOPICS.researchRequested]: queues.research,
  },
  log,
});

// --- Story events ---------------------------------------------------------------
// Phase 0 only logs them. Later phases route by status, for example:
//   to === "SCRIPTING"  -> Layer 2 script generator
//   to === "PRODUCTION" -> Layer 3 production (which calls createRenderJob)
//   to === "APPROVED"   -> Layer 4 scheduler
const storyWorker = new Worker(
  QUEUE_NAMES.storyEvents,
  instrumented<{ storyId: string; from: string; to: string }>(QUEUE_NAMES.storyEvents, async (job) => {
    log.info({ story_id: job.data.storyId, from: job.data.from, to: job.data.to }, "story status changed");
  }),
  { connection, concurrency: 5 },
);

// --- Trend research (the "Research trends" button) ------------------------------------
// One at a time: it uses Ollama, and the 16 GB Mac can only hold one model at once.
const researchWorker = new Worker(
  QUEUE_NAMES.research,
  instrumented<{ researchId: string }>(QUEUE_NAMES.research, (job) =>
    runResearch({ db: database.db, llm, notifier, log }, job.data.researchId),
  ),
  { connection, concurrency: 1 },
);

// --- Render dispatch to the Windows laptop -----------------------------------------
const renderWorker = new Worker(
  QUEUE_NAMES.renderDispatch,
  instrumented<Parameters<typeof dispatchRender>[1]>(QUEUE_NAMES.renderDispatch, (job) =>
    dispatchRender({ db: database.db, gateway, notifier, log }, job.data, job.attemptsMade),
  ),
  // One at a time: the RTX 4050 renders one image set at once anyway.
  { connection, concurrency: 1 },
);

// --- Maintenance ----------------------------------------------------------------------
let gatewayWasUp: boolean | undefined;

const maintenanceWorker = new Worker(
  QUEUE_NAMES.maintenance,
  instrumented<Record<string, never>>(QUEUE_NAMES.maintenance, async (job) => {
    if (job.name === "heartbeat") {
      // A tiny job whose only purpose is to show up in Tempo, Loki and Prometheus.
      log.info("heartbeat");
      return;
    }

    if (job.name === "gateway-health") {
      let up = false;
      try {
        const health = await gateway.health();
        up = health.ok;
        if (!health.ok) {
          log.warn({ health }, "render gateway degraded");
        }
      } catch (error) {
        log.warn({ err: error }, "render gateway unreachable");
      }

      // Keep the gauge at 0 or 1 by only adding the difference.
      if (gatewayWasUp === undefined) {
        gatewayUp.add(up ? 1 : 0);
      } else if (up !== gatewayWasUp) {
        gatewayUp.add(up ? 1 : -1);
        await notifier.send(
          up ? "Vivobook is back" : "Vivobook render node is down",
          up
            ? "Renders will resume."
            : "New images will wait until it is back. Scripts and publishing are unaffected.",
          up ? "default" : "high",
        );
      }
      gatewayWasUp = up;
    }
  }),
  { connection, concurrency: 1 },
);

// Job schedulers are upserts: restarting the workers does not create duplicates.
await queues.maintenance.upsertJobScheduler("heartbeat", { every: 60_000 }, { name: "heartbeat" });
await queues.maintenance.upsertJobScheduler("gateway-health", { every: 30_000 }, { name: "gateway-health" });

log.info("workers started");

async function shutdown(signal: string): Promise<void> {
  log.info({ signal }, "shutting down workers");
  await relay.stop();
  await Promise.all([
    storyWorker.close(),
    researchWorker.close(),
    renderWorker.close(),
    maintenanceWorker.close(),
  ]);
  await Promise.all(Object.values(queues).map((queue) => queue.close()));
  await database.close();
  await stopTelemetry();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
