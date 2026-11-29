/**
 * Test doubles for the gateway: a fake ComfyUI and a fake Mac (S3 storage uploads +
 * API callbacks), each a tiny HTTP server on a random local port.
 *
 * They behave like the real thing for the endpoints the gateway uses, and can be
 * told to misbehave (run out of memory, reject an expired URL) for the tests.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

/** The bytes the fake ComfyUI returns for an image, so tests can check sha256 values. */
export const fakeImageBytes = (filename: string) => Buffer.from(`PNG:${filename}`);

export interface FakeComfy {
  url: string;
  /** Workflows received on POST /prompt, in order. */
  prompts: Array<Record<string, { class_type: string; inputs: Record<string, unknown> }>>;
  freeCalls: number;
  /** When true, the NEXT prompt fails with a CUDA out-of-memory error. */
  failNextWithOom: boolean;
  /** Pre-register a finished prompt (to test resuming after a restart). */
  addFinishedPrompt(promptId: string, prefix: string, count: number): void;
  close(): Promise<void>;
}

export async function startFakeComfy(): Promise<FakeComfy> {
  const history = new Map<string, unknown>();

  const state: Omit<FakeComfy, "url" | "close"> = {
    prompts: [],
    freeCalls: 0,
    failNextWithOom: false,
    addFinishedPrompt(promptId, prefix, count) {
      history.set(promptId, successEntry(prefix, count));
    },
  };

  function successEntry(prefix: string, count: number) {
    const images = Array.from({ length: count }, (_, i) => ({
      filename: `${prefix}_${String(i + 1).padStart(5, "0")}_.png`,
      subfolder: "",
      type: "output",
    }));
    return { status: { status_str: "success", completed: true, messages: [] }, outputs: { "9": { images } } };
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://fake");

    if (request.method === "POST" && url.pathname === "/prompt") {
      const body = JSON.parse((await readBody(request)).toString()) as {
        prompt: FakeComfy["prompts"][number];
      };
      state.prompts.push(body.prompt);
      const promptId = `prompt-${state.prompts.length}`;

      if (state.failNextWithOom) {
        state.failNextWithOom = false;
        history.set(promptId, {
          status: {
            status_str: "error",
            completed: false,
            messages: [
              [
                "execution_error",
                { exception_type: "torch.OutOfMemoryError", exception_message: "CUDA out of memory." },
              ],
            ],
          },
          outputs: {},
        });
      } else {
        // Find the batch size and the SaveImage prefix in the submitted graph.
        const nodes = Object.values(body.prompt);
        const latent = nodes.find((node) => node.class_type === "EmptyLatentImage");
        const save = nodes.find((node) => node.class_type === "SaveImage");
        history.set(
          promptId,
          successEntry(String(save?.inputs.filename_prefix), Number(latent?.inputs.batch_size ?? 1)),
        );
      }
      return json(response, 200, { prompt_id: promptId, number: state.prompts.length, node_errors: {} });
    }

    if (request.method === "GET" && url.pathname.startsWith("/history/")) {
      const promptId = decodeURIComponent(url.pathname.slice("/history/".length));
      const entry = history.get(promptId);
      return json(response, 200, entry ? { [promptId]: entry } : {});
    }

    if (request.method === "GET" && url.pathname === "/view") {
      response.writeHead(200, { "content-type": "image/png" });
      return response.end(fakeImageBytes(url.searchParams.get("filename") ?? ""));
    }

    if (request.method === "POST" && url.pathname === "/upload/image") {
      await readBody(request);
      return json(response, 200, { name: "reference.png", subfolder: "", type: "input" });
    }

    if (request.method === "GET" && url.pathname === "/system_stats") {
      return json(response, 200, {
        devices: [
          {
            name: "cuda:0 NVIDIA GeForce RTX 4050 Laptop GPU",
            type: "cuda",
            vram_total: 6_442_450_944,
            vram_free: 5_000_000_000,
          },
        ],
      });
    }

    if (request.method === "POST" && url.pathname === "/free") {
      state.freeCalls += 1;
      await readBody(request);
      return json(response, 200, {});
    }

    json(response, 404, { error: "not found" });
  });

  const url = await listen(server);
  return Object.assign(state, {
    url,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  });
}

export interface FakeMac {
  url: string;
  /** Uploaded files by output name. */
  uploads: Map<string, Buffer>;
  callbacks: unknown[];
  refreshCalls: unknown[];
  close(): Promise<void>;
}

/**
 * Stands in for S3 storage (PUT /upload/<name>) and the API (/callback, /refresh).
 * An upload URL containing "sig=expired" is rejected with 403, like an old presigned URL.
 */
export async function startFakeMac(): Promise<FakeMac> {
  const state = {
    uploads: new Map<string, Buffer>(),
    callbacks: [] as unknown[],
    refreshCalls: [] as unknown[],
  };
  let baseUrl = "";

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://fake");
    const body = await readBody(request);

    if (request.method === "PUT" && url.pathname.startsWith("/upload/")) {
      if (url.searchParams.get("sig") === "expired") {
        response.writeHead(403);
        return response.end("Request has expired");
      }
      state.uploads.set(url.pathname.slice("/upload/".length), body);
      response.writeHead(200);
      return response.end();
    }

    if (request.method === "POST" && url.pathname === "/callback") {
      state.callbacks.push(JSON.parse(body.toString()));
      response.writeHead(204);
      return response.end();
    }

    if (request.method === "POST" && url.pathname === "/refresh") {
      const payload = JSON.parse(body.toString()) as { names: string[] };
      state.refreshCalls.push(payload);
      return json(response, 200, {
        outputs: payload.names.map((name) => ({
          name,
          uploadUrl: `${baseUrl}/upload/${name}?sig=fresh`,
          contentType: "image/png",
        })),
      });
    }

    response.writeHead(404);
    response.end();
  });

  baseUrl = await listen(server);
  return Object.assign(state, {
    url: baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  });
}
