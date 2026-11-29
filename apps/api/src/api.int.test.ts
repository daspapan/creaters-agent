/**
 * API integration tests: real Postgres, fake clock, fake storage, requests sent
 * with app.inject() (no network port).
 *
 * Covers P0-T06, P0-T07, P0-T08 and the internal routes the render gateway uses.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { CONTRACT_VERSION, CONTRACT_VERSION_HEADER } from "@kids/contracts";
import { FakeClock } from "@kids/core";
import {
  auditEvents,
  getStory,
  outbox,
  renderJobs,
  saveResearchResult,
  seed,
  stories,
  users,
  type DbHandle,
} from "@kids/db";
import { sampleResearchOutput } from "@kids/llm/src/testing";
import { freshTestDb } from "@kids/db/src/testing";
import { buildServer, type StorageLike } from "./server";
import { hashPassword } from "./auth/password";
import { generateTotpSecret, totpCode } from "./auth/totp";
import { loadConfig } from "./config";

const GATEWAY_TOKEN = "test-gateway-token-1234567890";
const PASSWORD = "a long test password";

let handle: DbHandle;
let app: FastifyInstance;
const clock = new FakeClock("2026-12-01T04:30:00Z"); // 10:00 IST
const storageState = { up: true };
const fakeStorage: StorageLike = {
  ping: async () => storageState.up,
  presignPut: async (key) => `http://macbook.local:9000/kids-content/${key}?signed=fresh`,
};

const accounts = {
  creator: { email: "ananya@example.com", secret: generateTotpSecret() },
  operator: { email: "ops@example.com", secret: generateTotpSecret() },
};

beforeAll(async () => {
  handle = await freshTestDb();
  await seed(handle.db);

  for (const [role, account] of Object.entries(accounts)) {
    await handle.db.insert(users).values({
      email: account.email,
      displayName: role,
      role: role as "creator" | "operator",
      passwordHash: await hashPassword(PASSWORD),
      totpSecret: account.secret,
    });
  }

  const config = loadConfig({
    DATABASE_URL: "unused-in-tests",
    COMFY_GATEWAY_TOKEN: GATEWAY_TOKEN,
    LOG_LEVEL: "silent",
  });
  app = await buildServer({ db: handle.db, storage: fakeStorage, clock, config });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await handle.close();
});

/**
 * Log in and return the session cookie header for later requests.
 * Sessions are reused per role, because the login route allows only 5 attempts
 * per minute (that limit is tested on its own at the end of this file).
 */
const sessionCache = new Map<string, string>();

async function loginAs(role: keyof typeof accounts, fresh = false): Promise<string> {
  const cached = sessionCache.get(role);
  if (cached && !fresh) {
    return cached;
  }
  const account = accounts[role];
  const response = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email: account.email, password: PASSWORD, totp: totpCode(account.secret, clock.now()) },
  });
  expect(response.statusCode).toBe(200);
  const cookie = response.cookies.find((c) => c.name === "kids_session");
  const header = `kids_session=${cookie!.value}`;
  if (!fresh) {
    sessionCache.set(role, header); // a "fresh" session is for one test only; keep the cached one
  }
  return header;
}

function internalHeaders(overrides: Record<string, string> = {}) {
  return {
    authorization: `Bearer ${GATEWAY_TOKEN}`,
    [CONTRACT_VERSION_HEADER]: CONTRACT_VERSION,
    ...overrides,
  };
}

describe("health", () => {
  it("/healthz is public and always ok", async () => {
    const response = await app.inject({ method: "GET", url: "/healthz" });
    expect(response.json()).toEqual({ ok: true });
  });

  it("/readyz reports 503 when storage is down", async () => {
    storageState.up = false;
    const response = await app.inject({ method: "GET", url: "/readyz" });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ database: true, storage: false });
    storageState.up = true;
  });
});

describe("OpenAPI docs", () => {
  it("serves the generated OpenAPI document at /docs/json without a login", async () => {
    const response = await app.inject({ method: "GET", url: "/docs/json" });
    expect(response.statusCode).toBe(200);
    expect(Object.keys(response.json().paths)).toContain("/stories/{id}/transition");
  });
});

describe("every non-public route needs credentials (P0-T06)", () => {
  it("returns 401 without a session or token", async () => {
    const protectedRoutes = app.registeredRoutes.filter(
      (route) => route.auth !== "public" && route.method !== "HEAD" && route.method !== "OPTIONS",
    );
    expect(protectedRoutes.length).toBeGreaterThan(4);

    for (const route of protectedRoutes) {
      const url = route.url.replace(":id", "ST-001");
      const response = await app.inject({ method: route.method as "GET", url, payload: {} });
      expect(response.statusCode, `${route.method} ${route.url}`).toBe(401);
    }
  });
});

describe("login (P0-T08)", () => {
  it("rejects a login without the 6-digit code", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: accounts.creator.email, password: PASSWORD },
    });
    expect(response.statusCode).toBe(400);
  });

  it("rejects a wrong code and writes an audit row", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: accounts.creator.email, password: PASSWORD, totp: "000000" },
    });
    expect(response.statusCode).toBe(401);
    const rows = await handle.db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.action, "auth.login_failed"), eq(auditEvents.entityId, accounts.creator.email)),
      );
    expect(rows.length).toBeGreaterThan(0);
  });

  it("accepts email + password + code and returns the user", async () => {
    const cookie = await loginAs("creator");
    const me = await app.inject({ method: "GET", url: "/auth/me", headers: { cookie } });
    expect(me.json()).toMatchObject({ email: accounts.creator.email, role: "creator" });
  });

  it("rejects an expired session", async () => {
    const cookie = await loginAs("creator", true);
    clock.advanceMinutes(13 * 60); // default session lifetime is 12 hours
    const me = await app.inject({ method: "GET", url: "/auth/me", headers: { cookie } });
    expect(me.statusCode).toBe(401);
    clock.set("2026-12-01T04:30:00Z");
  });
});

describe("story transitions over HTTP", () => {
  beforeAll(async () => {
    await handle.db
      .insert(stories)
      .values({ id: "ST-950", title: "Ready to approve", status: "READY_TO_SCHEDULE" });
  });

  it("an operator cannot approve: 403 and an audit row (P0-T07)", async () => {
    const cookie = await loginAs("operator");
    const response = await app.inject({
      method: "POST",
      url: "/stories/ST-950/transition",
      headers: { cookie },
      payload: { to: "APPROVED", expectedVersion: 1 },
    });
    expect(response.statusCode).toBe(403);

    const denied = await handle.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.action, "story.transition_denied"), eq(auditEvents.entityId, "ST-950")));
    expect(denied).toHaveLength(1);
  });

  it("the creator can approve, and sees the allowed next moves", async () => {
    const cookie = await loginAs("creator");
    const before = await app.inject({ method: "GET", url: "/stories/ST-950", headers: { cookie } });
    expect(before.json().allowedNext).toContain("APPROVED");

    const response = await app.inject({
      method: "POST",
      url: "/stories/ST-950/transition",
      headers: { cookie },
      payload: { to: "APPROVED", expectedVersion: 1 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "APPROVED", version: 2 });
  });

  it("a stale page gets 409", async () => {
    const cookie = await loginAs("creator");
    const response = await app.inject({
      method: "POST",
      url: "/stories/ST-950/transition",
      headers: { cookie },
      payload: { to: "READY_TO_SCHEDULE", expectedVersion: 1 },
    });
    expect(response.statusCode).toBe(409);
  });

  it("an unknown story gets 404", async () => {
    const cookie = await loginAs("creator");
    const response = await app.inject({ method: "GET", url: "/stories/ST-404", headers: { cookie } });
    expect(response.statusCode).toBe(404);
  });
});

describe("internal routes for the render gateway", () => {
  const view = {
    renderId: "render-1",
    workflowId: "sdxl-ipadapter-image",
    status: "succeeded",
    attempts: 1,
    outputs: [{ name: "thumb_1x1", sha256: "c".repeat(64), bytes: 2048 }],
    queuedAt: "2026-12-01T04:30:00.000Z",
    finishedAt: "2026-12-01T04:31:00.000Z",
  };

  beforeAll(async () => {
    await handle.db.insert(renderJobs).values({
      id: "render-1",
      storyId: "ST-004",
      workflowId: "sdxl-ipadapter-image",
      workflowSha256: "d".repeat(64),
      status: "running",
      request: {
        outputKeys: { thumb_1x1: { key: "assets/images/ST-004/thumb_1x1.png", contentType: "image/png" } },
      },
    });
  });

  it("rejects a missing or wrong token (X-T01)", async () => {
    const noToken = await app.inject({ method: "POST", url: "/internal/render-complete", payload: view });
    expect(noToken.statusCode).toBe(401);
    const wrong = await app.inject({
      method: "POST",
      url: "/internal/render-complete",
      headers: internalHeaders({ authorization: "Bearer nope" }),
      payload: view,
    });
    expect(wrong.statusCode).toBe(401);
  });

  it("rejects a different contract version (X-T03)", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/internal/render-complete",
      headers: internalHeaders({ [CONTRACT_VERSION_HEADER]: "999" }),
      payload: view,
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("CONTRACT_VERSION_MISMATCH");
  });

  it("stores a finished render", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/internal/render-complete",
      headers: internalHeaders(),
      payload: view,
    });
    expect(response.statusCode).toBe(204);
    const [job] = await handle.db.select().from(renderJobs).where(eq(renderJobs.id, "render-1"));
    expect(job?.status).toBe("succeeded");
  });

  it("re-signs upload URLs when the gateway asks (X-T08)", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/internal/render-upload-urls",
      headers: internalHeaders(),
      payload: { renderId: "render-1", names: ["thumb_1x1"] },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().outputs[0].uploadUrl).toContain("signed=fresh");
  });

  it("a render the Mac never sent gets 404", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/internal/render-complete",
      headers: internalHeaders(),
      payload: { ...view, renderId: "unknown" },
    });
    expect(response.statusCode).toBe(404);
  });
});

describe("trend research (the Research trends button)", () => {
  const nicheForm = {
    niche: "Bedtime stories with moral lessons for Indian kids, Hindi and English",
    ageGroups: ["3-5", "5-8"],
    languages: ["en", "hi"],
    platforms: ["instagram", "youtube"],
    keywords: ["diwali"],
  };
  let researchId = "";

  it("starts a run: 202, status queued, and an outbox event for the worker", async () => {
    const cookie = await loginAs("creator");
    const outboxBefore = await handle.db.$count(outbox);
    const response = await app.inject({
      method: "POST",
      url: "/research",
      headers: { cookie },
      payload: nicheForm,
    });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({ status: "queued", ideaCount: 0 });
    researchId = response.json().id;
    expect(await handle.db.$count(outbox)).toBe(outboxBefore + 1);
  });

  it("rejects a niche that is too short", async () => {
    const cookie = await loginAs("creator");
    const response = await app.inject({
      method: "POST",
      url: "/research",
      headers: { cookie },
      payload: { ...nicheForm, niche: "kids" },
    });
    expect(response.statusCode).toBe(400);
  });

  it("lists runs and shows one with its result", async () => {
    const cookie = await loginAs("operator"); // the operator may look, and start runs
    const list = await app.inject({ method: "GET", url: "/research", headers: { cookie } });
    expect(list.json().map((run: { id: string }) => run.id)).toContain(researchId);

    // Pretend the worker finished.
    await saveResearchResult(
      handle.db,
      researchId,
      {
        ...sampleResearchOutput(),
        items: [],
        sources: [],
        degraded: false,
        droppedDuplicates: [],
        decisions: {},
      },
      { model: "qwen3:8b", promptVersion: "research-v1" },
    );
    const detail = await app.inject({ method: "GET", url: `/research/${researchId}`, headers: { cookie } });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ status: "succeeded", ideaCount: 5, model: "qwen3:8b" });
    expect(detail.json().result.hooks.length).toBeGreaterThan(0);
  });

  it("only the creator can decide on ideas", async () => {
    const cookie = await loginAs("operator");
    const response = await app.inject({
      method: "POST",
      url: `/research/${researchId}/ideas/0/decision`,
      headers: { cookie },
      payload: { decision: "approve" },
    });
    expect(response.statusCode).toBe(403);
  });

  it("approving an idea creates a story in SCRIPTING, linked to the run, with audit rows", async () => {
    const cookie = await loginAs("creator");
    const response = await app.inject({
      method: "POST",
      url: `/research/${researchId}/ideas/0/decision`,
      headers: { cookie },
      payload: { decision: "approve" },
    });
    expect(response.statusCode).toBe(200);
    const { storyId, alreadyDecided } = response.json();
    expect(alreadyDecided).toBe(false);
    expect(storyId).toMatch(/^ST-\d{3,}$/);

    const story = await getStory(handle.db, storyId);
    expect(story).toMatchObject({ title: "The Sleepy Lantern of Jaipur", status: "SCRIPTING", researchId });
    const audits = await handle.db.select().from(auditEvents).where(eq(auditEvents.entityId, storyId));
    expect(audits.map((a) => a.action).sort()).toEqual(["story.created_from_research", "story.transition"]);
  });

  it("a double click does not create a second story", async () => {
    const cookie = await loginAs("creator");
    const response = await app.inject({
      method: "POST",
      url: `/research/${researchId}/ideas/0/decision`,
      headers: { cookie },
      payload: { decision: "approve" },
    });
    expect(response.json().alreadyDecided).toBe(true);
  });

  it("'maybe next month' and 'skip' file the idea as DEFERRED / SKIPPED", async () => {
    const cookie = await loginAs("creator");
    const deferred = await app.inject({
      method: "POST",
      url: `/research/${researchId}/ideas/1/decision`,
      headers: { cookie },
      payload: { decision: "defer" },
    });
    const skipped = await app.inject({
      method: "POST",
      url: `/research/${researchId}/ideas/3/decision`,
      headers: { cookie },
      payload: { decision: "skip" },
    });
    expect((await getStory(handle.db, deferred.json().storyId)).status).toBe("DEFERRED");
    expect((await getStory(handle.db, skipped.json().storyId)).status).toBe("SKIPPED");
    expect(deferred.json().storyId).not.toBe(skipped.json().storyId);
  });

  it("an idea that does not exist gets 404", async () => {
    const cookie = await loginAs("creator");
    const response = await app.inject({
      method: "POST",
      url: `/research/${researchId}/ideas/9/decision`,
      headers: { cookie },
      payload: { decision: "approve" },
    });
    expect(response.statusCode).toBe(404);
  });
});

describe("login rate limit", () => {
  it("answers 429 after 5 attempts in a minute from the same address", async () => {
    let lastStatus = 0;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const response = await app.inject({
        method: "POST",
        url: "/auth/login",
        remoteAddress: "10.0.0.99", // a fresh address, so earlier tests do not count
        payload: { email: "guess@example.com", password: "guessing", totp: "123456" },
      });
      lastStatus = response.statusCode;
    }
    expect(lastStatus).toBe(429);
  });
});
