/**
 * The gateway's HTTP server (Windows laptop, port 7860).
 *
 *   POST /render         queue a render (idempotent by renderId)
 *   GET  /render/:id     status of one render
 *   GET  /healthz        ComfyUI, GPU, models and workflows at a glance
 *   GET  /metrics        Prometheus metrics (from this laptop only, for Grafana Alloy)
 *
 * Every request except /metrics must pass three checks, in this order:
 *   1. caller IP is in ALLOWED_IPS (when set)      -> 403 FORBIDDEN_IP
 *   2. bearer token matches GATEWAY_TOKEN          -> 401 UNAUTHORIZED
 *   3. x-contract-version matches ours             -> 409 CONTRACT_VERSION_MISMATCH
 */

import { timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import {
  CONTRACT_VERSION,
  CONTRACT_VERSION_HEADER,
  RenderRequest,
  type GatewayHealth,
  type RenderErrorCode,
} from "@kids/contracts";
import type { ComfyClient } from "./comfy-client";
import type { GatewayConfig } from "./config";
import type { JobStore } from "./job-store";
import { comfyUp, registry, vramFreeBytes } from "./metrics";
import { checkModels } from "./models";
import type { RenderRunner } from "./runner";
import { WorkflowError, listWorkflows, loadWorkflow } from "./workflows";

export interface GatewayDeps {
  config: GatewayConfig;
  store: JobStore;
  runner: RenderRunner;
  comfy: ComfyClient;
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function sendError(reply: FastifyReply, status: number, code: RenderErrorCode, message: string) {
  return reply.code(status).send({ code, message });
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function buildGateway(deps: GatewayDeps): Promise<FastifyInstance> {
  const { config, store, runner, comfy } = deps;
  const app = Fastify({ logger: { level: config.LOG_LEVEL }, bodyLimit: 1_000_000 });

  // ------------------------------------------------------------------ access checks
  app.addHook("onRequest", async (request, reply) => {
    const path = request.url.split("?")[0];

    // Metrics are only for the local monitoring agent (Grafana Alloy on this laptop).
    if (path === "/metrics") {
      if (!LOOPBACK.has(request.ip)) {
        return sendError(reply, 403, "FORBIDDEN_IP", "Metrics are only served to this laptop.");
      }
      return;
    }

    if (config.ALLOWED_IPS.length > 0 && !config.ALLOWED_IPS.includes(request.ip.replace("::ffff:", ""))) {
      request.log.warn({ ip: request.ip }, "request from an address that is not allowed");
      return sendError(reply, 403, "FORBIDDEN_IP", "This address may not use the render gateway.");
    }

    const header = request.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token || !safeEqual(token, config.GATEWAY_TOKEN)) {
      return sendError(reply, 401, "UNAUTHORIZED", "Missing or wrong gateway token.");
    }

    if (request.headers[CONTRACT_VERSION_HEADER] !== CONTRACT_VERSION) {
      return sendError(
        reply,
        409,
        "CONTRACT_VERSION_MISMATCH",
        `Gateway speaks contract ${CONTRACT_VERSION}. Pull the same commit on both laptops.`,
      );
    }
  });

  // ------------------------------------------------------------------ POST /render
  app.post("/render", async (request, reply) => {
    const parsed = RenderRequest.safeParse(request.body);
    if (!parsed.success) {
      return sendError(
        reply,
        400,
        "BAD_REQUEST",
        parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      );
    }
    const renderRequest = parsed.data;

    // Same renderId again (the Mac retried): return what we already have. No second render.
    const existing = store.get(renderRequest.renderId);
    if (existing) {
      return reply.code(200).send(existing.view);
    }

    // Is the workflow here, and is it the same file the Mac has? (X-T03)
    try {
      const workflow = await loadWorkflow(config.WORKFLOWS_DIR, renderRequest.workflowId);
      if (workflow.sha256 !== renderRequest.workflowSha256) {
        return sendError(
          reply,
          409,
          "WORKFLOW_HASH_MISMATCH",
          `Workflow ${renderRequest.workflowId} differs between the laptops. Run infra/windows/deploy.ps1 on the Vivobook.`,
        );
      }
    } catch (error) {
      if (error instanceof WorkflowError) {
        return sendError(reply, error.code === "WORKFLOW_NOT_FOUND" ? 404 : 400, error.code, error.message);
      }
      throw error;
    }

    // Are the model files the expected ones? If not, hold renders (503 makes the Mac retry later). (X-T04)
    const models = await checkModels(config.MODELS_MANIFEST, config.COMFY_MODELS_DIR);
    const badModels = models.filter((model) => !model.ok);
    if (badModels.length > 0) {
      return sendError(
        reply,
        503,
        "MODEL_MISMATCH",
        `Model files differ from models.yaml: ${badModels.map((m) => `${m.file} (${m.problem})`).join(", ")}`,
      );
    }

    const view = {
      renderId: renderRequest.renderId,
      workflowId: renderRequest.workflowId,
      status: "queued" as const,
      attempts: 0,
      outputs: [],
      queuedAt: new Date().toISOString(),
    };
    await store.save({ request: renderRequest, view });
    runner.enqueue(renderRequest.renderId);
    return reply.code(202).send(view);
  });

  // ------------------------------------------------------------------ GET /render/:id
  app.get<{ Params: { id: string } }>("/render/:id", async (request, reply) => {
    const job = store.get(request.params.id);
    if (!job) {
      return sendError(reply, 404, "BAD_REQUEST", `No render ${request.params.id} on this laptop.`);
    }
    return job.view;
  });

  // ------------------------------------------------------------------ GET /healthz
  app.get("/healthz", async () => {
    let comfyStatus: GatewayHealth["comfy"] = { up: false };
    try {
      const stats = await comfy.systemStats();
      const gpu = stats.devices[0];
      comfyStatus = {
        up: true,
        device: gpu?.name,
        vramTotalMb: gpu ? Math.round(gpu.vram_total / 1_048_576) : undefined,
        vramFreeMb: gpu ? Math.round(gpu.vram_free / 1_048_576) : undefined,
      };
      if (gpu) {
        vramFreeBytes.set(gpu.vram_free);
      }
    } catch {
      // ComfyUI Desktop is closed, starting up, or crashed.
    }
    comfyUp.set(comfyStatus.up ? 1 : 0);

    const models = await checkModels(config.MODELS_MANIFEST, config.COMFY_MODELS_DIR);
    const health: GatewayHealth = {
      ok: comfyStatus.up && models.every((model) => model.ok),
      contractVersion: CONTRACT_VERSION,
      comfy: comfyStatus,
      models,
      workflows: await listWorkflows(config.WORKFLOWS_DIR),
      queueDepth: store.countUnfinished(),
    };
    return health;
  });

  // ------------------------------------------------------------------ GET /metrics
  app.get("/metrics", async (_request, reply) => {
    reply.header("content-type", registry.contentType);
    return registry.metrics();
  });

  return app;
}
