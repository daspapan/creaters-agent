/**
 * HTTP client for the render gateway on the Windows laptop.
 *
 * Every call sends the bearer token and the contract version header. Responses
 * are validated with the shared Zod schemas, so a gateway running different
 * code fails loudly here instead of producing odd data later.
 */

import {
  CONTRACT_VERSION,
  CONTRACT_VERSION_HEADER,
  GatewayHealth,
  RenderJobView,
  type RenderRequest,
} from "@kids/contracts";

/** Thrown when the gateway answers with an error. `code` comes from RenderErrorCode. */
export class GatewayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "GatewayError";
  }

  /**
   * Worth retrying later? True for "the laptop is busy, asleep or restarting",
   * false for "your request is wrong" (retrying would fail the same way).
   */
  get retryable(): boolean {
    return this.status >= 500 || this.status === 429 || this.code === "COMFY_UNAVAILABLE";
  }
}

export interface GatewayClientOptions {
  baseUrl: string; // e.g. http://vivobook.local:7860
  token: string;
  timeoutMs?: number;
}

export class GatewayClient {
  constructor(private readonly options: GatewayClientOptions) {}

  /** Submit a render. Sending the same renderId twice returns the existing job. */
  async submit(request: RenderRequest): Promise<RenderJobView> {
    const body = await this.call("POST", "/render", request);
    return RenderJobView.parse(body);
  }

  async get(renderId: string): Promise<RenderJobView> {
    const body = await this.call("GET", `/render/${encodeURIComponent(renderId)}`);
    return RenderJobView.parse(body);
  }

  async health(): Promise<GatewayHealth> {
    const body = await this.call("GET", "/healthz");
    return GatewayHealth.parse(body);
  }

  private async call(method: "GET" | "POST", path: string, payload?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${this.options.baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.options.token}`,
          [CONTRACT_VERSION_HEADER]: CONTRACT_VERSION,
          ...(payload ? { "content-type": "application/json" } : {}),
        },
        body: payload ? JSON.stringify(payload) : undefined,
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
      });
    } catch (error) {
      // Connection refused, DNS failure, timeout: the laptop is off, asleep or off the network.
      throw new GatewayError(
        503,
        "COMFY_UNAVAILABLE",
        `Render gateway unreachable: ${(error as Error).message}`,
      );
    }

    const text = await response.text();
    const json: unknown = text ? JSON.parse(text) : null;

    if (!response.ok) {
      const error = (json ?? {}) as { code?: string; message?: string };
      throw new GatewayError(response.status, error.code ?? "UNKNOWN", error.message ?? response.statusText);
    }
    return json;
  }
}
