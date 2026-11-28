/**
 * The LAN contract between the MacBook (production worker + API) and the
 * render gateway on the Windows laptop.
 *
 * Both sides import these Zod schemas, so a change here is a compile error on
 * whichever side was not updated. At runtime the gateway also checks the
 * `x-contract-version` header, which catches the two laptops running different
 * commits (test X-T03).
 *
 * Flow:
 *   1. Mac  -> POST /render            (RenderRequest)            -> 202 RenderJobView
 *   2. Gateway renders with ComfyUI, uploads each image to the presigned PUT URL
 *   3. Gateway -> POST callbackUrl     (RenderJobView, final state)
 *   4. Mac can also poll GET /render/:renderId at any time
 */

import { z } from "zod";

/** Bump when a schema below changes in a way the other side must know about. */
export const CONTRACT_VERSION = "1";

/** Header that carries CONTRACT_VERSION on every request in both directions. */
export const CONTRACT_VERSION_HEADER = "x-contract-version";

/** A sha256 hash written as 64 lowercase hex characters. */
export const Sha256Hex = z.string().regex(/^[a-f0-9]{64}$/, "expected a lowercase sha256 hex string");

/** Short, URL-safe identifier, e.g. "sdxl-thumbnail" or a story/render id. */
export const Slug = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/, "expected a short slug");

/** One image the gateway must produce and where to upload it. */
export const RenderOutputSpec = z.object({
  /** Logical name, matches an asset kind on the Mac, e.g. "thumb_1x1" or "carousel_3". */
  name: Slug,
  /** Presigned S3 storage PUT URL. The gateway never holds storage credentials. */
  uploadUrl: z.url(),
  contentType: z.enum(["image/png", "image/jpeg", "image/webp"]).default("image/png"),
});
export type RenderOutputSpec = z.infer<typeof RenderOutputSpec>;

/** A reference image (for IP-Adapter) the gateway downloads before rendering. */
export const RenderInputSpec = z.object({
  /** Name of the workflow placeholder this file fills, e.g. "reference_image". */
  name: Slug,
  /** Presigned S3 storage GET URL. */
  downloadUrl: z.url(),
  /** File name to save it under in ComfyUI's input folder. */
  filename: z.string().regex(/^[a-zA-Z0-9._-]{1,120}$/),
});
export type RenderInputSpec = z.infer<typeof RenderInputSpec>;

/** Values that fill the {{placeholders}} in a workflow template. */
export const RenderParams = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]));
export type RenderParams = z.infer<typeof RenderParams>;

/** Body of POST /render. */
export const RenderRequest = z.object({
  /** Unique per render. Sending the same renderId twice returns the existing job (idempotent). */
  renderId: Slug,
  /** Which workflow file in infra/comfy/workflows to run, without ".json". */
  workflowId: Slug,
  /** sha256 of that workflow file as the Mac knows it. Must match the gateway's copy. */
  workflowSha256: Sha256Hex,
  params: RenderParams,
  seed: z.number().int().nonnegative(),
  inputs: z.array(RenderInputSpec).max(8).default([]),
  outputs: z.array(RenderOutputSpec).min(1).max(12),
  /** Gateway POSTs the final RenderJobView here. */
  callbackUrl: z.url(),
  /** Gateway POSTs here to get fresh upload URLs if the originals expired (test X-T08). */
  refreshUrlsUrl: z.url(),
  /** W3C trace context from the Mac, so one trace spans both machines (test X-T09). */
  traceparent: z.string().optional(),
});
export type RenderRequest = z.infer<typeof RenderRequest>;

export const RenderStatus = z.enum(["queued", "running", "uploading", "succeeded", "failed"]);
export type RenderStatus = z.infer<typeof RenderStatus>;

/** Error codes the gateway can return. Kept as a closed list so the Mac can react to each. */
export const RenderErrorCode = z.enum([
  "UNAUTHORIZED",
  "FORBIDDEN_IP",
  "CONTRACT_VERSION_MISMATCH",
  "WORKFLOW_NOT_FOUND",
  "WORKFLOW_HASH_MISMATCH",
  "MODEL_MISMATCH",
  "COMFY_UNAVAILABLE",
  "OUT_OF_MEMORY",
  "INPUT_DOWNLOAD_FAILED",
  "UPLOAD_FAILED",
  "RENDER_FAILED",
  "BAD_REQUEST",
]);
export type RenderErrorCode = z.infer<typeof RenderErrorCode>;

export const RenderError = z.object({
  code: RenderErrorCode,
  message: z.string(),
});
export type RenderError = z.infer<typeof RenderError>;

/** One uploaded image, reported back to the Mac. */
export const RenderedOutput = z.object({
  name: Slug,
  sha256: Sha256Hex,
  bytes: z.number().int().positive(),
});
export type RenderedOutput = z.infer<typeof RenderedOutput>;

/** What GET /render/:id returns, and what the gateway sends to callbackUrl. */
export const RenderJobView = z.object({
  renderId: Slug,
  workflowId: Slug,
  status: RenderStatus,
  /** How many times the gateway tried (an out-of-memory retry counts as a second attempt). */
  attempts: z.number().int().nonnegative(),
  /** ComfyUI's own prompt id, useful when reading ComfyUI logs. */
  comfyPromptId: z.string().optional(),
  outputs: z.array(RenderedOutput).default([]),
  error: RenderError.optional(),
  queuedAt: z.iso.datetime(),
  startedAt: z.iso.datetime().optional(),
  finishedAt: z.iso.datetime().optional(),
  /** Peak GPU memory used during the render, in MB, when the gateway can read it. */
  peakVramMb: z.number().nonnegative().optional(),
});
export type RenderJobView = z.infer<typeof RenderJobView>;

/** Body the gateway sends to refreshUrlsUrl. */
export const RefreshUploadUrlsRequest = z.object({
  renderId: Slug,
  names: z.array(Slug).min(1),
});
export type RefreshUploadUrlsRequest = z.infer<typeof RefreshUploadUrlsRequest>;

/** The Mac's answer: fresh presigned URLs for the requested outputs. */
export const RefreshUploadUrlsResponse = z.object({
  outputs: z.array(RenderOutputSpec).min(1),
});
export type RefreshUploadUrlsResponse = z.infer<typeof RefreshUploadUrlsResponse>;

/** GET /healthz on the gateway. */
export const GatewayHealth = z.object({
  /** true only when ComfyUI is up AND every model matches the manifest. */
  ok: z.boolean(),
  contractVersion: z.string(),
  comfy: z.object({
    up: z.boolean(),
    device: z.string().optional(),
    vramTotalMb: z.number().optional(),
    vramFreeMb: z.number().optional(),
  }),
  models: z.array(
    z.object({
      file: z.string(),
      expectedSha256: Sha256Hex,
      ok: z.boolean(),
      problem: z.string().optional(),
    }),
  ),
  workflows: z.array(z.object({ id: Slug, sha256: Sha256Hex })),
  queueDepth: z.number().int().nonnegative(),
});
export type GatewayHealth = z.infer<typeof GatewayHealth>;
