/**
 * Render dispatch: prepare a render on the Mac and hand it to the Windows gateway.
 *
 * Two steps, so a sleeping Vivobook never loses work (test X-T05):
 *
 *   1. createRenderJob()  - runs right away on the Mac. Saves a render_job row,
 *                           signs upload URLs, and queues a "dispatch" job.
 *   2. dispatchRender()   - the BullMQ job. Sends the request to the gateway.
 *                           If the gateway is unreachable it throws, and BullMQ
 *                           retries every 30 s for up to 30 minutes. After 10
 *                           minutes of failures it pushes an alert to the phone.
 */

import type { Queue } from "bullmq";
import { eq } from "drizzle-orm";
import type { RenderOutputSpec, RenderParams, RenderRequest } from "@kids/contracts";
import { recordAudit, renderJobs, type Database } from "@kids/db";
import { objectKeys } from "@kids/storage";
import { currentTraceparent, type Logger } from "@kids/telemetry";
import type { Notifier } from "../notify";
import { GatewayError, type GatewayClient } from "./gateway-client";
import { workflowSha256 } from "./workflows";

export interface RenderStorage {
  presignPut(key: string, contentType: string): Promise<string>;
}

export interface CreateRenderInput {
  renderId: string;
  storyId: string;
  workflowId: string;
  params: RenderParams;
  seed: number;
  /** Logical output names, e.g. ["thumb_1x1", "cover_4x5"]. */
  outputNames: string[];
}

export interface DispatchConfig {
  /** e.g. http://macbook.local:4000, the API as the Vivobook reaches it. */
  apiBaseUrlForGateway: string;
}

/** How long a render may wait for the gateway before we alert (X-T05). */
export const ALERT_AFTER_MS = 10 * 60_000;
/** Retry every 30 s, 60 times: 30 minutes in total. */
export const DISPATCH_JOB_OPTIONS = {
  attempts: 60,
  backoff: { type: "fixed" as const, delay: 30_000 },
  removeOnComplete: 500,
};

export async function createRenderJob(
  deps: { db: Database; storage: RenderStorage; renderQueue: Queue; config: DispatchConfig },
  input: CreateRenderInput,
): Promise<RenderRequest> {
  const sha = await workflowSha256(input.workflowId);

  // Sign one upload URL per output. Remember the keys so the API can re-sign later (X-T08).
  const outputs: RenderOutputSpec[] = [];
  const outputKeys: Record<string, { key: string; contentType: string }> = {};
  for (const name of input.outputNames) {
    const key = objectKeys.image(input.storyId, name);
    const contentType = "image/png";
    outputs.push({ name, uploadUrl: await deps.storage.presignPut(key, contentType), contentType });
    outputKeys[name] = { key, contentType };
  }

  const request: RenderRequest = {
    renderId: input.renderId,
    workflowId: input.workflowId,
    workflowSha256: sha,
    params: input.params,
    seed: input.seed,
    inputs: [],
    outputs,
    callbackUrl: `${deps.config.apiBaseUrlForGateway}/internal/render-complete`,
    refreshUrlsUrl: `${deps.config.apiBaseUrlForGateway}/internal/render-upload-urls`,
    traceparent: currentTraceparent(),
  };

  // Store the request WITHOUT the signed URLs (they are short-lived secrets), plus the keys.
  const { outputs: _signed, ...requestWithoutUrls } = request;
  await deps.db
    .insert(renderJobs)
    .values({
      id: input.renderId,
      storyId: input.storyId,
      workflowId: input.workflowId,
      workflowSha256: sha,
      status: "queued",
      request: { ...requestWithoutUrls, outputKeys },
    })
    .onConflictDoNothing(); // same renderId twice = same job

  // jobId = renderId, so queueing the same render twice is a no-op.
  await deps.renderQueue.add(
    "dispatch",
    { request, firstQueuedAt: Date.now() },
    { ...DISPATCH_JOB_OPTIONS, jobId: input.renderId },
  );
  return request;
}

export interface DispatchJobData {
  request: RenderRequest;
  firstQueuedAt: number;
}

export async function dispatchRender(
  deps: { db: Database; gateway: GatewayClient; notifier: Notifier; log: Logger; now?: () => number },
  data: DispatchJobData,
  attemptsMade: number,
): Promise<void> {
  const now = deps.now ?? Date.now;
  const { request } = data;

  try {
    const view = await deps.gateway.submit(request);
    await deps.db
      .update(renderJobs)
      .set({ status: view.status, attempts: view.attempts, result: view, updatedAt: new Date() })
      .where(eq(renderJobs.id, request.renderId));
    deps.log.info({ render_id: request.renderId, status: view.status }, "render handed to gateway");
  } catch (error) {
    if (error instanceof GatewayError && !error.retryable) {
      // The request itself is wrong (e.g. workflow hash mismatch). Retrying cannot help.
      await deps.db
        .update(renderJobs)
        .set({
          status: "failed",
          result: { error: { code: error.code, message: error.message } },
          updatedAt: new Date(),
        })
        .where(eq(renderJobs.id, request.renderId));
      await recordAudit(deps.db, {
        actorType: "system",
        actorId: "render-dispatch",
        action: "render.rejected",
        entityType: "render_job",
        entityId: request.renderId,
        after: { code: error.code, message: error.message },
      });
      await deps.notifier.send("Render rejected", `${request.renderId}: ${error.message}`, "high");
      return; // finished, do not retry
    }

    // Gateway unreachable or busy: alert once when we pass the 10-minute mark, then let BullMQ retry.
    const waitedMs = now() - data.firstQueuedAt;
    const previousWaitMs = waitedMs - DISPATCH_JOB_OPTIONS.backoff.delay;
    if (waitedMs >= ALERT_AFTER_MS && previousWaitMs < ALERT_AFTER_MS) {
      await deps.notifier.send(
        "Vivobook not reachable",
        `Render ${request.renderId} has waited ${Math.round(waitedMs / 60_000)} min. Is the Windows laptop awake and on Wi-Fi?`,
        "high",
      );
    }
    deps.log.warn(
      { render_id: request.renderId, attempt: attemptsMade + 1, err: error },
      "gateway not ready; will retry",
    );
    throw error;
  }
}
