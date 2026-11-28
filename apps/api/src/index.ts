/**
 * API entry point (MacBook).
 *
 * Order matters: telemetry starts BEFORE the other imports are loaded, so
 * OpenTelemetry can patch http, pg and fastify as they load. That is why the
 * rest of the app is pulled in with a dynamic `import()` below.
 */

import { startTelemetry } from "@kids/telemetry";

const stopTelemetry = startTelemetry("api");

const { loadConfig } = await import("./config");
const { buildServer } = await import("./server");
const { createDb } = await import("@kids/db");
const { Storage, storageConfigFromEnv } = await import("@kids/storage");
const { systemClock } = await import("@kids/core");

const config = loadConfig();
const database = createDb(config.DATABASE_URL);
const storage = new Storage(storageConfigFromEnv());

// Make sure the bucket exists. If storage is not up yet, carry on: /readyz will say so.
await storage
  .ensureBucket()
  .catch((error: unknown) => console.warn("Could not create the bucket yet:", error));

const app = await buildServer({ db: database.db, storage, clock: systemClock, config });

// Close cleanly on Ctrl+C or `docker stop`, so in-flight requests finish and telemetry is flushed.
async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, "shutting down");
  await app.close();
  await database.close();
  await stopTelemetry();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ port: config.API_PORT, host: config.API_HOST });
