/**
 * The render runner: takes queued jobs one at a time and drives ComfyUI.
 *
 * One at a time on purpose: the RTX 4050 has 6 GB of VRAM, and two SDXL renders
 * at once would run out of memory.
 *
 * Steps for one job:
 *   1. download reference images from S3 storage (presigned GET) and upload them to ComfyUI
 *   2. fill the workflow template and queue it in ComfyUI (or resume the saved prompt)
 *   3. wait for ComfyUI to finish; on out-of-memory, free VRAM and retry in low-VRAM mode
 *   4. download each image from ComfyUI and upload it to S3 storage (presigned PUT)
 *   5. tell the Mac (callback), whether it worked or not
 */

import {
  CONTRACT_VERSION,
  CONTRACT_VERSION_HEADER,
  RefreshUploadUrlsResponse,
  type RenderErrorCode,
  type RenderOutputSpec,
  type RenderedOutput,
} from "@kids/contracts";
import { sha256Hex } from "@kids/core";
import { withRemoteParent, withSpan, type Logger } from "@kids/telemetry";
import {
  ComfyError,
  historyErrorText,
  historyImages,
  looksLikeOutOfMemory,
  type ComfyClient,
  type ComfyHistoryEntry,
  type ComfyImageRef,
} from "./comfy-client";
import type { JobStore, StoredJob } from "./job-store";
import { renderDuration, renderOom, renderQueueDepth, renderRequests } from "./metrics";
import { WorkflowError, fillTemplate, loadWorkflow } from "./workflows";

export interface RunnerDeps {
  store: JobStore;
  comfy: ComfyClient;
  log: Logger;
  token: string;
  workflowsDir: string;
  renderTimeoutMs: number;
  pollIntervalMs: number;
}

/** An error that ends a job, with the code the Mac will see. */
class RenderFailure extends Error {
  constructor(
    readonly code: RenderErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class RenderRunner {
  private readonly queue: string[] = [];
  private running = false;
  /** Resolves when the queue becomes empty. Used by tests and on shutdown. */
  private idleWaiters: Array<() => void> = [];

  constructor(private readonly deps: RunnerDeps) {}

  /** Add a job id to the queue and start working if we are idle. */
  enqueue(renderId: string): void {
    if (!this.queue.includes(renderId)) {
      this.queue.push(renderId);
    }
    renderQueueDepth.set(this.deps.store.countUnfinished());
    void this.drain();
  }

  /** Wait until nothing is queued or running. */
  async idle(): Promise<void> {
    if (!this.running && this.queue.length === 0) {
      return;
    }
    await new Promise<void>((resolve) => this.idleWaiters.push(resolve));
  }

  private async drain(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      while (this.queue.length > 0) {
        const renderId = this.queue.shift()!;
        const job = this.deps.store.get(renderId);
        if (job) {
          await this.runJob(job);
        }
        renderQueueDepth.set(this.deps.store.countUnfinished());
      }
    } finally {
      this.running = false;
      const waiters = this.idleWaiters;
      this.idleWaiters = [];
      waiters.forEach((resolve) => resolve());
    }
  }

  private async runJob(job: StoredJob): Promise<void> {
    const { request } = job;
    const started = Date.now();

    // Join the trace started on the Mac, so the whole render shows as one trace (X-T09).
    await withRemoteParent(request.traceparent, () =>
      withSpan(
        "render.job",
        { "render.id": request.renderId, "render.workflow": request.workflowId },
        async () => {
          job.view.status = "running";
          job.view.startedAt = job.view.startedAt ?? new Date().toISOString();
          await this.deps.store.save(job);

          try {
            const images = await this.renderWithOomRetry(job);
            job.view.status = "uploading";
            await this.deps.store.save(job);

            job.view.outputs = await this.uploadOutputs(job, images);
            job.view.status = "succeeded";
            job.view.error = undefined;
            renderRequests.inc({ workflow: request.workflowId, result: "succeeded" });
          } catch (error) {
            const failure = this.toFailure(error);
            job.view.status = "failed";
            job.view.error = { code: failure.code, message: failure.message };
            renderRequests.inc({ workflow: request.workflowId, result: "failed" });
            this.deps.log.error({ render_id: request.renderId, err: error }, "render failed");
          }

          job.view.finishedAt = new Date().toISOString();
          await this.deps.store.save(job);
          renderDuration.observe({ workflow: request.workflowId }, (Date.now() - started) / 1000);
          await this.sendCallback(job);
        },
      ),
    );
  }

  /**
   * Run the workflow. On an out-of-memory error, free VRAM and try once more in
   * low-VRAM mode: one image per prompt instead of a whole batch (test X-T07).
   */
  private async renderWithOomRetry(job: StoredJob): Promise<ComfyImageRef[]> {
    try {
      job.view.attempts += 1;
      return await this.render(job, false);
    } catch (error) {
      if (!(error instanceof ComfyError) || !error.outOfMemory) {
        throw error;
      }
      renderOom.inc();
      this.deps.log.warn(
        { render_id: job.request.renderId },
        "out of GPU memory; freeing VRAM and retrying in low-VRAM mode",
      );
      await this.deps.comfy.freeMemory();
      job.view.comfyPromptId = undefined; // start a fresh prompt
      job.view.attempts += 1;
      await this.deps.store.save(job);
      return this.render(job, true);
    }
  }

  /**
   * Queue the workflow (or resume a saved prompt) and wait for its images.
   * In low-VRAM mode we queue one prompt per output with batch_size 1.
   */
  private async render(job: StoredJob, lowVram: boolean): Promise<ComfyImageRef[]> {
    const { request } = job;
    const workflow = await loadWorkflow(this.deps.workflowsDir, request.workflowId);

    // Reference images: download from S3 storage, hand to ComfyUI, remember the stored names.
    const inputValues: Record<string, string> = {};
    for (const input of request.inputs) {
      const response = await fetch(input.downloadUrl);
      if (!response.ok) {
        throw new RenderFailure(
          "INPUT_DOWNLOAD_FAILED",
          `Could not download ${input.name} (${response.status})`,
        );
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      inputValues[`input:${input.name}`] = await this.deps.comfy.uploadImage(input.filename, bytes);
    }

    const baseValues = { ...request.params, ...inputValues, output_prefix: request.renderId };
    const wanted = request.outputs.length;

    // Resume after a restart: if we already queued a prompt, just wait for it (X-T06).
    if (!lowVram && job.view.comfyPromptId) {
      const entry = await this.waitForPrompt(job.view.comfyPromptId);
      return this.pickImages(entry, wanted);
    }

    if (!lowVram) {
      const filled = fillTemplate(workflow.template, {
        ...baseValues,
        seed: request.seed,
        batch_size: wanted,
      });
      job.view.comfyPromptId = await this.deps.comfy.queuePrompt(filled as object);
      await this.deps.store.save(job);
      const entry = await this.waitForPrompt(job.view.comfyPromptId);
      return this.pickImages(entry, wanted);
    }

    // Low-VRAM mode: one image at a time, seed + index so each frame still differs.
    const images: ComfyImageRef[] = [];
    for (let index = 0; index < wanted; index += 1) {
      const filled = fillTemplate(workflow.template, {
        ...baseValues,
        seed: request.seed + index,
        batch_size: 1,
        output_prefix: `${request.renderId}_${index}`,
      });
      const promptId = await this.deps.comfy.queuePrompt(filled as object);
      const entry = await this.waitForPrompt(promptId);
      images.push(...this.pickImages(entry, 1));
    }
    return images;
  }

  /** Poll ComfyUI's history until the prompt finishes, fails, or times out. */
  private async waitForPrompt(promptId: string): Promise<ComfyHistoryEntry> {
    const deadline = Date.now() + this.deps.renderTimeoutMs;
    while (Date.now() < deadline) {
      const entry = await this.deps.comfy.getHistory(promptId);
      if (entry?.status?.status_str === "error") {
        const text = historyErrorText(entry);
        throw new ComfyError(text, looksLikeOutOfMemory(text));
      }
      if (entry?.status?.completed) {
        return entry;
      }
      await sleep(this.deps.pollIntervalMs);
    }
    throw new RenderFailure(
      "RENDER_FAILED",
      `ComfyUI did not finish within ${Math.round(this.deps.renderTimeoutMs / 1000)} s`,
    );
  }

  private pickImages(entry: ComfyHistoryEntry, wanted: number): ComfyImageRef[] {
    const images = historyImages(entry);
    if (images.length < wanted) {
      throw new RenderFailure(
        "RENDER_FAILED",
        `Workflow produced ${images.length} images, expected ${wanted}`,
      );
    }
    return images.slice(0, wanted);
  }

  /** Upload image i to outputs[i]. If URLs have expired, ask the Mac for fresh ones once (X-T08). */
  private async uploadOutputs(job: StoredJob, images: ComfyImageRef[]): Promise<RenderedOutput[]> {
    const uploaded: RenderedOutput[] = [];

    for (let index = 0; index < job.request.outputs.length; index += 1) {
      let output = job.request.outputs[index]!;
      const bytes = await this.deps.comfy.downloadImage(images[index]!);

      let response = await this.put(output, bytes);
      if (response.status === 403 || response.status === 400) {
        // S3 storage answers 403 "Request has expired" for an old presigned URL.
        output = await this.refreshUploadUrl(job, output.name);
        response = await this.put(output, bytes);
      }
      if (!response.ok) {
        throw new RenderFailure("UPLOAD_FAILED", `Upload of ${output.name} failed with ${response.status}`);
      }

      uploaded.push({ name: output.name, sha256: sha256Hex(bytes), bytes: bytes.length });
    }
    return uploaded;
  }

  private async put(output: RenderOutputSpec, bytes: Buffer): Promise<Response> {
    try {
      return await fetch(output.uploadUrl, {
        method: "PUT",
        headers: { "content-type": output.contentType },
        body: new Uint8Array(bytes),
      });
    } catch (error) {
      // Without this, a network error here would be reported as "ComfyUI unreachable".
      throw new RenderFailure(
        "UPLOAD_FAILED",
        `Could not reach S3 storage on the Mac: ${(error as Error).message}`,
      );
    }
  }

  private async refreshUploadUrl(job: StoredJob, name: string): Promise<RenderOutputSpec> {
    const response = await fetch(job.request.refreshUrlsUrl, {
      method: "POST",
      headers: this.macHeaders(),
      body: JSON.stringify({ renderId: job.request.renderId, names: [name] }),
    });
    if (!response.ok) {
      throw new RenderFailure(
        "UPLOAD_FAILED",
        `The Mac could not re-sign the upload URL (${response.status})`,
      );
    }
    const fresh = RefreshUploadUrlsResponse.parse(await response.json()).outputs[0]!;
    // Keep the fresh URL in the job, in case we need it again after a restart.
    job.request.outputs = job.request.outputs.map((o) => (o.name === name ? fresh : o));
    await this.deps.store.save(job);
    return fresh;
  }

  /** Tell the Mac how it went. Retries a few times; the Mac also polls, so this is not critical. */
  private async sendCallback(job: StoredJob): Promise<void> {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const response = await fetch(job.request.callbackUrl, {
          method: "POST",
          headers: this.macHeaders(),
          body: JSON.stringify(job.view),
        });
        if (response.ok) {
          return;
        }
        this.deps.log.warn({ status: response.status, attempt }, "callback rejected by the Mac");
      } catch (error) {
        this.deps.log.warn({ err: error, attempt }, "callback could not reach the Mac");
      }
      await sleep(attempt * 1_000);
    }
  }

  private macHeaders(): Record<string, string> {
    return {
      authorization: `Bearer ${this.deps.token}`,
      [CONTRACT_VERSION_HEADER]: CONTRACT_VERSION,
      "content-type": "application/json",
    };
  }

  private toFailure(error: unknown): RenderFailure {
    if (error instanceof RenderFailure) {
      return error;
    }
    if (error instanceof WorkflowError) {
      return new RenderFailure(error.code, error.message);
    }
    if (error instanceof ComfyError) {
      return new RenderFailure(error.outOfMemory ? "OUT_OF_MEMORY" : "RENDER_FAILED", error.message);
    }
    if (error instanceof TypeError) {
      // fetch() throws TypeError when it cannot connect at all.
      return new RenderFailure("COMFY_UNAVAILABLE", `ComfyUI is not reachable: ${error.message}`);
    }
    return new RenderFailure("RENDER_FAILED", (error as Error).message);
  }
}
