/**
 * Render gateway tests against a fake ComfyUI and a fake Mac.
 *
 * Covers X-T01 (auth), X-T03 (workflow hash / contract), X-T04 (model check),
 * X-T06 (resume after restart), X-T07 (out of memory), X-T08 (expired upload URL),
 * idempotent submit, and the full happy path.
 */
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTRACT_VERSION, CONTRACT_VERSION_HEADER, type RenderJobView } from "@kids/contracts";
import { sha256Hex } from "@kids/core";
import { createLogger } from "@kids/telemetry";
import { ComfyClient } from "./comfy-client";
import { loadConfig, type GatewayConfig } from "./config";
import { JobStore } from "./job-store";
import { RenderRunner } from "./runner";
import { buildGateway } from "./server";
import { loadWorkflow } from "./workflows";
import { fakeImageBytes, startFakeComfy, startFakeMac, type FakeComfy, type FakeMac } from "./testing/fakes";

const TOKEN = "gateway-test-token-123456";
const WORKFLOWS_DIR = fileURLToPath(new URL("../../../infra/comfy/workflows", import.meta.url));
const log = createLogger("gateway-test");

let comfy: FakeComfy;
let mac: FakeMac;
let workflowSha: string;

beforeAll(async () => {
  comfy = await startFakeComfy();
  mac = await startFakeMac();
  workflowSha = (await loadWorkflow(WORKFLOWS_DIR, "sdxl-text-image")).sha256;
});

afterAll(async () => {
  await comfy.close();
  await mac.close();
});

/** A fresh gateway with its own empty job folder. */
async function makeGateway(overrides: Partial<Record<keyof GatewayConfig, string>> = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), "gateway-"));
  const config = loadConfig({
    GATEWAY_TOKEN: TOKEN,
    COMFY_URL: comfy.url,
    WORKFLOWS_DIR,
    DATA_DIR: dataDir,
    POLL_INTERVAL_MS: "10",
    LOG_LEVEL: "silent",
    ...overrides,
  });
  const store = new JobStore(join(dataDir, "jobs"));
  const comfyClient = new ComfyClient(config.COMFY_URL);
  const runner = new RenderRunner({
    store,
    comfy: comfyClient,
    log,
    token: TOKEN,
    workflowsDir: WORKFLOWS_DIR,
    renderTimeoutMs: 5_000,
    pollIntervalMs: 10,
  });
  const app = await buildGateway({ config, store, runner, comfy: comfyClient });
  return { app, store, runner, dataDir };
}

const headers = (extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${TOKEN}`,
  [CONTRACT_VERSION_HEADER]: CONTRACT_VERSION,
  ...extra,
});

function renderBody(renderId: string, outputs = ["thumb_1x1"], sig = "ok") {
  return {
    renderId,
    workflowId: "sdxl-text-image",
    workflowSha256: workflowSha,
    params: {
      positive_prompt: "a bunny with an umbrella",
      negative_prompt: "text, watermark",
      width: 1024,
      height: 1024,
      steps: 25,
    },
    seed: 7,
    outputs: outputs.map((name) => ({ name, uploadUrl: `${mac.url}/upload/${name}?sig=${sig}` })),
    callbackUrl: `${mac.url}/callback`,
    refreshUrlsUrl: `${mac.url}/refresh`,
  };
}

let current: Awaited<ReturnType<typeof makeGateway>>;
beforeEach(async () => {
  comfy.prompts.length = 0;
  comfy.freeCalls = 0;
  mac.uploads.clear();
  mac.callbacks.length = 0;
  mac.refreshCalls.length = 0;
  current = await makeGateway();
});
afterEach(async () => {
  await current.app.close();
});

describe("access checks (X-T01, X-T03)", () => {
  it("rejects a missing or wrong token", async () => {
    const none = await current.app.inject({ method: "GET", url: "/healthz" });
    expect(none.statusCode).toBe(401);
    const wrong = await current.app.inject({
      method: "GET",
      url: "/healthz",
      headers: headers({ authorization: "Bearer x" }),
    });
    expect(wrong.statusCode).toBe(401);
  });

  it("rejects callers outside ALLOWED_IPS", async () => {
    const strict = await makeGateway({ ALLOWED_IPS: "192.168.1.20" });
    const response = await strict.app.inject({
      method: "GET",
      url: "/healthz",
      headers: headers(),
      remoteAddress: "192.168.1.99",
    });
    expect(response.statusCode).toBe(403);
    const allowed = await strict.app.inject({
      method: "GET",
      url: "/healthz",
      headers: headers(),
      remoteAddress: "192.168.1.20",
    });
    expect(allowed.statusCode).toBe(200);
    await strict.app.close();
  });

  it("rejects a different contract version", async () => {
    const response = await current.app.inject({
      method: "GET",
      url: "/healthz",
      headers: headers({ [CONTRACT_VERSION_HEADER]: "0" }),
    });
    expect(response.statusCode).toBe(409);
  });

  it("rejects a workflow whose hash differs from the Mac's copy", async () => {
    const body = { ...renderBody("hash-mismatch"), workflowSha256: "f".repeat(64) };
    const response = await current.app.inject({
      method: "POST",
      url: "/render",
      headers: headers(),
      payload: body,
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("WORKFLOW_HASH_MISMATCH");
    expect(comfy.prompts).toHaveLength(0);
  });

  it("returns 404 for a workflow this laptop does not have", async () => {
    const body = { ...renderBody("no-workflow"), workflowId: "does-not-exist" };
    const response = await current.app.inject({
      method: "POST",
      url: "/render",
      headers: headers(),
      payload: body,
    });
    expect(response.statusCode).toBe(404);
  });

  it("serves /metrics to this laptop only", async () => {
    const local = await current.app.inject({ method: "GET", url: "/metrics" });
    expect(local.statusCode).toBe(200);
    expect(local.body).toContain("render_requests_total");
    const remote = await current.app.inject({
      method: "GET",
      url: "/metrics",
      remoteAddress: "192.168.1.20",
    });
    expect(remote.statusCode).toBe(403);
  });
});

describe("rendering", () => {
  it("renders, uploads every image with the right hash, and calls the Mac back", async () => {
    const submit = await current.app.inject({
      method: "POST",
      url: "/render",
      headers: headers(),
      payload: renderBody("happy-1", ["carousel_1", "carousel_2"]),
    });
    expect(submit.statusCode).toBe(202);
    await current.runner.idle();

    const view = (
      await current.app.inject({ method: "GET", url: "/render/happy-1", headers: headers() })
    ).json() as RenderJobView;
    expect(view.status).toBe("succeeded");
    expect(view.attempts).toBe(1);

    // One ComfyUI prompt with batch_size 2, filled from the request.
    expect(comfy.prompts).toHaveLength(1);
    expect(comfy.prompts[0]!["5"]!.inputs).toMatchObject({ width: 1024, height: 1024, batch_size: 2 });
    expect(comfy.prompts[0]!["3"]!.inputs.seed).toBe(7);

    // Both images uploaded, hashes reported correctly.
    const expected = fakeImageBytes("happy-1_00001_.png");
    expect(mac.uploads.get("carousel_1")).toEqual(expected);
    expect(view.outputs[0]).toEqual({
      name: "carousel_1",
      sha256: sha256Hex(expected),
      bytes: expected.length,
    });
    expect(mac.callbacks).toHaveLength(1);
  });

  it("is idempotent: the same renderId twice renders once", async () => {
    await current.app.inject({
      method: "POST",
      url: "/render",
      headers: headers(),
      payload: renderBody("idem-1"),
    });
    await current.runner.idle();
    const again = await current.app.inject({
      method: "POST",
      url: "/render",
      headers: headers(),
      payload: renderBody("idem-1"),
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().status).toBe("succeeded");
    expect(comfy.prompts).toHaveLength(1);
  });

  it("on out-of-memory, frees VRAM and retries one image at a time (X-T07)", async () => {
    comfy.failNextWithOom = true;
    await current.app.inject({
      method: "POST",
      url: "/render",
      headers: headers(),
      payload: renderBody("oom-1", ["carousel_1", "carousel_2", "carousel_3"]),
    });
    await current.runner.idle();

    const view = current.store.get("oom-1")!.view;
    expect(view.status).toBe("succeeded");
    expect(view.attempts).toBe(2);
    expect(comfy.freeCalls).toBe(1);
    // 1 failed batch prompt + 3 single-image prompts with different seeds.
    expect(comfy.prompts).toHaveLength(4);
    expect(comfy.prompts.slice(1).map((p) => p["5"]!.inputs.batch_size)).toEqual([1, 1, 1]);
    expect(comfy.prompts.slice(1).map((p) => p["3"]!.inputs.seed)).toEqual([7, 8, 9]);
  });

  it("asks the Mac for a fresh upload URL when the old one expired (X-T08)", async () => {
    await current.app.inject({
      method: "POST",
      url: "/render",
      headers: headers(),
      payload: renderBody("expired-1", ["thumb_1x1"], "expired"),
    });
    await current.runner.idle();

    expect(current.store.get("expired-1")!.view.status).toBe("succeeded");
    expect(mac.refreshCalls).toEqual([{ renderId: "expired-1", names: ["thumb_1x1"] }]);
    expect(mac.uploads.has("thumb_1x1")).toBe(true);
  });

  it("fails clearly when a placeholder has no value", async () => {
    const body = renderBody("missing-param");
    const { steps: _drop, ...params } = body.params;
    await current.app.inject({
      method: "POST",
      url: "/render",
      headers: headers(),
      payload: { ...body, params },
    });
    await current.runner.idle();

    const view = current.store.get("missing-param")!.view;
    expect(view.status).toBe("failed");
    expect(view.error).toMatchObject({ code: "BAD_REQUEST" });
    expect(view.error?.message).toContain("steps");
    expect(mac.callbacks).toHaveLength(1); // the Mac still hears about it
  });
});

describe("restart and health", () => {
  it("resumes a saved in-progress job without queuing it in ComfyUI again (X-T06)", async () => {
    // Simulate: the gateway queued prompt "saved-prompt" and then the laptop restarted.
    comfy.addFinishedPrompt("saved-prompt", "resume-1", 1);
    await current.store.save({
      request: {
        ...renderBody("resume-1"),
        inputs: [],
        outputs: renderBody("resume-1").outputs.map((o) => ({ ...o, contentType: "image/png" as const })),
      },
      view: {
        renderId: "resume-1",
        workflowId: "sdxl-text-image",
        status: "running",
        attempts: 1,
        comfyPromptId: "saved-prompt",
        outputs: [],
        queuedAt: new Date().toISOString(),
      },
    });

    // A brand-new store + runner reading the same folder = the gateway after restart.
    const store = new JobStore(join(current.dataDir, "jobs"));
    await store.load();
    const runner = new RenderRunner({
      store,
      comfy: new ComfyClient(comfy.url),
      log,
      token: TOKEN,
      workflowsDir: WORKFLOWS_DIR,
      renderTimeoutMs: 5_000,
      pollIntervalMs: 10,
    });
    for (const job of store.unfinished()) {
      runner.enqueue(job.view.renderId);
    }
    await runner.idle();

    expect(store.get("resume-1")!.view.status).toBe("succeeded");
    expect(comfy.prompts).toHaveLength(0); // nothing re-rendered
  });

  it("holds renders when a model file differs from models.yaml (X-T04)", async () => {
    const modelsDir = await mkdtemp(join(tmpdir(), "models-"));
    await writeFile(join(modelsDir, "base.safetensors"), "not the real model");
    const manifest = join(modelsDir, "models.yaml");
    await writeFile(manifest, `models:\n  - file: base.safetensors\n    sha256: "${"a".repeat(64)}"\n`);

    const strict = await makeGateway({ COMFY_MODELS_DIR: modelsDir, MODELS_MANIFEST: manifest });
    const submit = await strict.app.inject({
      method: "POST",
      url: "/render",
      headers: headers(),
      payload: renderBody("model-1"),
    });
    expect(submit.statusCode).toBe(503);
    expect(submit.json().code).toBe("MODEL_MISMATCH");

    const health = (await strict.app.inject({ method: "GET", url: "/healthz", headers: headers() })).json();
    expect(health.ok).toBe(false);
    expect(health.models[0]).toMatchObject({ file: "base.safetensors", ok: false });
    await strict.app.close();
  });

  it("reports GPU details and workflow hashes on /healthz", async () => {
    const health = (await current.app.inject({ method: "GET", url: "/healthz", headers: headers() })).json();
    expect(health.ok).toBe(true);
    expect(health.comfy.device).toContain("RTX 4050");
    expect(health.workflows).toContainEqual({ id: "sdxl-text-image", sha256: workflowSha });
  });

  it("reports ComfyUI down when it is not running", async () => {
    const down = await makeGateway({ COMFY_URL: "http://127.0.0.1:9" });
    const health = (await down.app.inject({ method: "GET", url: "/healthz", headers: headers() })).json();
    expect(health.ok).toBe(false);
    expect(health.comfy.up).toBe(false);
    await down.app.close();
  });
});
