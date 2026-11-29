import { describe, expect, it } from "vitest";
import { RenderJobView, RenderRequest } from "./render";

// A valid request, reused and tweaked by each test.
const validRequest = {
  renderId: "ST-004-thumb-v1",
  workflowId: "sdxl-ipadapter-image",
  workflowSha256: "a".repeat(64),
  params: { positive_prompt: "a bunny in the rain", width: 1080, height: 1080 },
  seed: 42,
  outputs: [{ name: "thumb_1x1", uploadUrl: "http://macbook.local:9000/kids-content/x.png?sig=1" }],
  callbackUrl: "http://macbook.local:4000/internal/render-complete",
  refreshUrlsUrl: "http://macbook.local:4000/internal/render-upload-urls",
};

describe("RenderRequest", () => {
  it("accepts a valid request and fills defaults", () => {
    const parsed = RenderRequest.parse(validRequest);
    expect(parsed.inputs).toEqual([]);
    expect(parsed.outputs[0]?.contentType).toBe("image/png");
  });

  it("rejects a workflow hash that is not sha256 hex", () => {
    const result = RenderRequest.safeParse({ ...validRequest, workflowSha256: "not-a-hash" });
    expect(result.success).toBe(false);
  });

  it("rejects ids with path characters (no directory traversal into ComfyUI folders)", () => {
    expect(RenderRequest.safeParse({ ...validRequest, renderId: "../etc" }).success).toBe(false);
    const badInput = { name: "ref", downloadUrl: "http://x.local/a.png", filename: "../../evil.png" };
    expect(RenderRequest.safeParse({ ...validRequest, inputs: [badInput] }).success).toBe(false);
  });

  it("caps outputs at 12 and requires at least one", () => {
    expect(RenderRequest.safeParse({ ...validRequest, outputs: [] }).success).toBe(false);
    const many = Array.from({ length: 13 }, (_, i) => ({ name: `c${i}`, uploadUrl: "http://m.local/x" }));
    expect(RenderRequest.safeParse({ ...validRequest, outputs: many }).success).toBe(false);
  });
});

describe("RenderJobView", () => {
  it("round-trips a finished job", () => {
    const view = {
      renderId: "r1",
      workflowId: "w1",
      status: "succeeded",
      attempts: 1,
      outputs: [{ name: "thumb_1x1", sha256: "b".repeat(64), bytes: 1234 }],
      queuedAt: "2026-12-01T10:00:00.000Z",
      finishedAt: "2026-12-01T10:00:30.000Z",
    };
    expect(RenderJobView.parse(view)).toMatchObject(view);
  });
});
