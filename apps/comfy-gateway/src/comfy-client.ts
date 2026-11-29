/**
 * Minimal client for ComfyUI's HTTP API (the same API ComfyUI Desktop's own UI uses).
 *
 * Endpoints we use:
 *   POST /prompt         queue a workflow, returns prompt_id
 *   GET  /history/:id    status and outputs of a finished prompt
 *   GET  /view           download one output image
 *   POST /upload/image   put a reference image into ComfyUI's input folder
 *   GET  /system_stats   GPU name and free VRAM
 *   POST /free           unload models / free VRAM (used before an out-of-memory retry)
 *
 * We poll /history instead of using ComfyUI's websocket. It is a little slower
 * (up to one poll interval) but much simpler to read and to test.
 */

export interface ComfyImageRef {
  filename: string;
  subfolder: string;
  type: string;
}

export interface ComfyHistoryEntry {
  status?: {
    status_str?: string; // "success" | "error"
    completed?: boolean;
    messages?: Array<[string, Record<string, unknown>]>;
  };
  outputs?: Record<string, { images?: ComfyImageRef[] }>;
}

export interface ComfyDevice {
  name: string;
  type: string;
  vram_total: number; // bytes
  vram_free: number; // bytes
}

/** ComfyUI refused or failed. `outOfMemory` is true when the GPU ran out of VRAM. */
export class ComfyError extends Error {
  constructor(
    message: string,
    readonly outOfMemory = false,
  ) {
    super(message);
    this.name = "ComfyError";
  }
}

/** Phrases ComfyUI/PyTorch use when the GPU runs out of memory. */
const OOM_PATTERNS = [/out of memory/i, /OutOfMemoryError/i, /Allocation on device/i];

export function looksLikeOutOfMemory(text: string): boolean {
  return OOM_PATTERNS.some((pattern) => pattern.test(text));
}

export class ComfyClient {
  constructor(
    private readonly baseUrl: string,
    private readonly clientId = "kids-comfy-gateway",
  ) {}

  async queuePrompt(workflow: object): Promise<string> {
    const response = await fetch(`${this.baseUrl}/prompt`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: workflow, client_id: this.clientId }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      prompt_id?: string;
      error?: unknown;
      node_errors?: unknown;
    };
    if (!response.ok || !body.prompt_id) {
      const detail = JSON.stringify(body.error ?? body.node_errors ?? body);
      throw new ComfyError(`ComfyUI rejected the workflow: ${detail}`, looksLikeOutOfMemory(detail));
    }
    return body.prompt_id;
  }

  /** The history entry, or undefined while the prompt is still queued or running. */
  async getHistory(promptId: string): Promise<ComfyHistoryEntry | undefined> {
    const response = await fetch(`${this.baseUrl}/history/${encodeURIComponent(promptId)}`);
    if (!response.ok) {
      throw new ComfyError(`ComfyUI /history answered ${response.status}`);
    }
    const body = (await response.json()) as Record<string, ComfyHistoryEntry>;
    return body[promptId];
  }

  async downloadImage(image: ComfyImageRef): Promise<Buffer> {
    const params = new URLSearchParams({
      filename: image.filename,
      subfolder: image.subfolder,
      type: image.type,
    });
    const response = await fetch(`${this.baseUrl}/view?${params.toString()}`);
    if (!response.ok) {
      throw new ComfyError(`Could not download ${image.filename} from ComfyUI (${response.status})`);
    }
    return Buffer.from(await response.arrayBuffer());
  }

  /** Upload a reference image; returns the name ComfyUI stored it under. */
  async uploadImage(filename: string, bytes: Buffer): Promise<string> {
    const form = new FormData();
    form.append("image", new Blob([new Uint8Array(bytes)]), filename);
    form.append("overwrite", "true");
    const response = await fetch(`${this.baseUrl}/upload/image`, { method: "POST", body: form });
    if (!response.ok) {
      throw new ComfyError(`ComfyUI /upload/image answered ${response.status}`);
    }
    const body = (await response.json()) as { name: string };
    return body.name;
  }

  async systemStats(): Promise<{ devices: ComfyDevice[] }> {
    const response = await fetch(`${this.baseUrl}/system_stats`, { signal: AbortSignal.timeout(3_000) });
    if (!response.ok) {
      throw new ComfyError(`ComfyUI /system_stats answered ${response.status}`);
    }
    return (await response.json()) as { devices: ComfyDevice[] };
  }

  /** Ask ComfyUI to unload models and release VRAM. */
  async freeMemory(): Promise<void> {
    await fetch(`${this.baseUrl}/free`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ unload_models: true, free_memory: true }),
    });
  }
}

/** Turn a history entry's error messages into one readable line. */
export function historyErrorText(entry: ComfyHistoryEntry): string {
  const messages = entry.status?.messages ?? [];
  const errors = messages
    .filter(([kind]) => kind === "execution_error")
    .map(([, data]) => `${String(data.exception_type ?? "")} ${String(data.exception_message ?? "")}`.trim());
  return errors.join(" | ") || "ComfyUI reported an error without details";
}

/** All images in a history entry, in node order then batch order. */
export function historyImages(entry: ComfyHistoryEntry): ComfyImageRef[] {
  const outputs = entry.outputs ?? {};
  const nodeIds = Object.keys(outputs).sort((a, b) => Number(a) - Number(b));
  return nodeIds.flatMap((id) => outputs[id]?.images ?? []).filter((image) => image.type === "output");
}
