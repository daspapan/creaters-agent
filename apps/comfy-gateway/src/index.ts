/**
 * Gateway entry point (Windows laptop).
 *
 * Run as a Windows service (see infra/windows/setup.ps1), or by hand:
 *   pnpm --filter @kids/comfy-gateway dev
 */

import { startTelemetry } from "@kids/telemetry";

// Traces go to the OTel Collector on the Mac (OTEL_EXPORTER_OTLP_ENDPOINT=http://macbook.local:4318).
const stopTelemetry = startTelemetry("comfy-gateway");

const { createLogger } = await import("@kids/telemetry");
const { loadConfig } = await import("./config");
const { ComfyClient } = await import("./comfy-client");
const { JobStore } = await import("./job-store");
const { RenderRunner } = await import("./runner");
const { buildGateway } = await import("./server");

const config = loadConfig();
const log = createLogger("comfy-gateway");
const store = new JobStore(`${config.DATA_DIR}/jobs`);
const comfy = new ComfyClient(config.COMFY_URL);
const runner = new RenderRunner({
  store,
  comfy,
  log,
  token: config.GATEWAY_TOKEN,
  workflowsDir: config.WORKFLOWS_DIR,
  renderTimeoutMs: config.RENDER_TIMEOUT_MS,
  pollIntervalMs: config.POLL_INTERVAL_MS,
});

// Pick up anything that was in progress when the gateway last stopped (X-T06).
await store.load();
for (const job of store.unfinished()) {
  log.info({ render_id: job.view.renderId, status: job.view.status }, "resuming unfinished render");
  runner.enqueue(job.view.renderId);
}

const app = await buildGateway({ config, store, runner, comfy });

async function shutdown(signal: string): Promise<void> {
  log.info({ signal }, "gateway stopping");
  await app.close();
  await stopTelemetry();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ port: config.GATEWAY_PORT, host: config.GATEWAY_HOST });
log.info({ comfy: config.COMFY_URL }, "render gateway listening");
