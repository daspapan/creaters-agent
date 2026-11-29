/**
 * dispatchRender with fakes (no network, no database).
 * Covers X-T05 (Vivobook asleep: wait, alert once after 10 min) and the
 * non-retryable path (bad workflow hash: fail at once, no endless retries).
 */
import { describe, expect, it, vi } from "vitest";
import type { RenderRequest } from "@kids/contracts";
import type { Database } from "@kids/db";
import { createLogger } from "@kids/telemetry";
import { ALERT_AFTER_MS, dispatchRender } from "./dispatch";
import { GatewayError, type GatewayClient } from "./gateway-client";

const request = { renderId: "r-1" } as RenderRequest;
const log = createLogger("test");

/** A fake Drizzle db that accepts update().set().where() and insert().values(). */
function fakeDb() {
  const updates: unknown[] = [];
  const db = {
    update: () => ({ set: (values: unknown) => ({ where: async () => updates.push(values) }) }),
    insert: () => ({ values: async () => undefined }),
  } as unknown as Database;
  return { db, updates };
}

function fakeNotifier() {
  return { send: vi.fn(async () => undefined) };
}

describe("dispatchRender", () => {
  it("keeps retrying while the gateway is unreachable, and alerts exactly once after 10 minutes", async () => {
    const gateway = {
      submit: async () => Promise.reject(new GatewayError(503, "COMFY_UNAVAILABLE", "offline")),
    } as unknown as GatewayClient;
    const notifier = fakeNotifier();
    const { db } = fakeDb();
    const firstQueuedAt = 0;

    // Simulate the retries BullMQ would make every 30 s for 15 minutes.
    for (let attempt = 0; attempt * 30_000 <= 15 * 60_000; attempt += 1) {
      const now = () => attempt * 30_000;
      await expect(
        dispatchRender({ db, gateway, notifier, log, now }, { request, firstQueuedAt }, attempt),
      ).rejects.toThrow(GatewayError);
    }

    expect(notifier.send).toHaveBeenCalledTimes(1);
    expect(ALERT_AFTER_MS).toBe(600_000);
  });

  it("fails at once on a non-retryable error (workflow hash mismatch)", async () => {
    const gateway = {
      submit: async () =>
        Promise.reject(new GatewayError(409, "WORKFLOW_HASH_MISMATCH", "redeploy Vivobook")),
    } as unknown as GatewayClient;
    const notifier = fakeNotifier();
    const { db, updates } = fakeDb();

    await expect(
      dispatchRender({ db, gateway, notifier, log }, { request, firstQueuedAt: 0 }, 0),
    ).resolves.toBeUndefined();
    expect(updates[0]).toMatchObject({ status: "failed" });
    expect(notifier.send).toHaveBeenCalledWith(
      "Render rejected",
      expect.stringContaining("redeploy"),
      "high",
    );
  });

  it("records the gateway's answer on success", async () => {
    const gateway = {
      submit: async () => ({
        renderId: "r-1",
        workflowId: "w",
        status: "queued",
        attempts: 0,
        outputs: [],
        queuedAt: new Date().toISOString(),
      }),
    } as unknown as GatewayClient;
    const { db, updates } = fakeDb();
    await dispatchRender({ db, gateway, notifier: fakeNotifier(), log }, { request, firstQueuedAt: 0 }, 0);
    expect(updates[0]).toMatchObject({ status: "queued" });
  });
});
