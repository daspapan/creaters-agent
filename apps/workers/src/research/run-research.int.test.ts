/**
 * The research job end to end, with a real database and a fake model and sources.
 * Covers P1-T05 (no outside source), P1-T08 (repeat ideas dropped), failures, and re-runs.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NicheInput, type ResearchResult } from "@kids/contracts";
import { createResearch, getResearch, seed, users, type DbHandle } from "@kids/db";
import { freshTestDb } from "@kids/db/src/testing";
import { OllamaClient } from "@kids/llm";
import { fakeOllamaFetch, sampleResearchOutput } from "@kids/llm/src/testing";
import { createLogger } from "@kids/telemetry";
import { removeDuplicateIdeas, runResearch, titleSimilarity } from "./run-research";
import type { TrendSource } from "./sources";

let handle: DbHandle;
let userId: string;
const log = createLogger("test");
const notifier = { send: vi.fn(async () => undefined) };

const niche = NicheInput.parse({
  niche: "Bedtime stories with moral lessons for Indian kids in Hindi and English",
  ageGroups: ["3-5"],
  languages: ["en"],
  platforms: ["instagram"],
});

const newsSource: TrendSource = {
  name: "google_news",
  enabled: () => true,
  fetch: async () => [
    { source: "google_news", title: "Parents love calm bedtime routines" },
    { source: "google_news", title: "Festival sharing stories" },
  ],
};
const brokenSource: TrendSource = {
  name: "google_news",
  enabled: () => true,
  fetch: async () => {
    throw new Error("offline");
  },
};

beforeAll(async () => {
  handle = await freshTestDb();
  await seed(handle.db);
  const [user] = await handle.db
    .insert(users)
    .values({ email: "a@example.com", displayName: "A", role: "creator", passwordHash: "x", totpSecret: "x" })
    .returning();
  userId = user!.id;
});

afterAll(async () => {
  await handle.close();
});

beforeEach(() => {
  notifier.send.mockClear();
});

async function newRun() {
  return createResearch(handle.db, { niche, requestedBy: userId, actorType: "creator" });
}

describe("runResearch", () => {
  it("saves trends, ideas, hooks and hashtags, and drops ideas that repeat a story", async () => {
    const run = await newRun();
    const { fetchFn } = fakeOllamaFetch([JSON.stringify(sampleResearchOutput())]);
    await runResearch(
      { db: handle.db, llm: new OllamaClient({ fetchFn }), notifier, log, sources: [newsSource] },
      run.id,
    );

    const saved = await getResearch(handle.db, run.id);
    expect(saved.status).toBe("succeeded");
    expect(saved.promptVersion).toBe("research-v1");

    const result = saved.result as ResearchResult;
    expect(result.ideas.map((i) => i.title)).not.toContain("The Little Star Who Was Afraid of the Dark");
    expect(result.droppedDuplicates).toEqual(["The Little Star Who Was Afraid of the Dark"]);
    expect(result.degraded).toBe(false);
    // Own posts were added as items, and evidence pointing past the list was removed.
    expect(result.items.some((item) => item.source === "own_posts")).toBe(true);
    expect(result.trends[1]!.evidence).toEqual([2]);
    // Every hashtag starts with "#".
    expect(result.hashtagSets.flatMap((s) => s.tags).every((tag) => tag.startsWith("#"))).toBe(true);
    expect(notifier.send).toHaveBeenCalledWith(
      "Trend research ready",
      expect.stringContaining("4 story ideas"),
    );
  });

  it("still produces a result, marked degraded, when no outside source works (P1-T05)", async () => {
    const run = await newRun();
    const { fetchFn } = fakeOllamaFetch([JSON.stringify(sampleResearchOutput())]);
    await runResearch(
      { db: handle.db, llm: new OllamaClient({ fetchFn }), notifier, log, sources: [brokenSource] },
      run.id,
    );

    const result = (await getResearch(handle.db, run.id)).result as ResearchResult;
    expect(result.degraded).toBe(true);
    expect(result.sources).toContainEqual({
      source: "google_news",
      ok: false,
      itemCount: 0,
      error: "offline",
    });
  });

  it("marks the run failed with a readable reason when the model keeps answering badly", async () => {
    const run = await newRun();
    const { fetchFn } = fakeOllamaFetch(["{ broken"]);
    await runResearch(
      { db: handle.db, llm: new OllamaClient({ fetchFn }), notifier, log, sources: [newsSource] },
      run.id,
    );

    const saved = await getResearch(handle.db, run.id);
    expect(saved.status).toBe("failed");
    expect(saved.error).toContain("valid JSON");
    expect(notifier.send).toHaveBeenCalledWith("Trend research failed", expect.any(String), "high");
  });

  it("does nothing when the job runs again for a finished run", async () => {
    const run = await newRun();
    const first = fakeOllamaFetch([JSON.stringify(sampleResearchOutput())]);
    await runResearch(
      {
        db: handle.db,
        llm: new OllamaClient({ fetchFn: first.fetchFn }),
        notifier,
        log,
        sources: [newsSource],
      },
      run.id,
    );
    const second = fakeOllamaFetch([JSON.stringify(sampleResearchOutput())]);
    await runResearch(
      {
        db: handle.db,
        llm: new OllamaClient({ fetchFn: second.fetchFn }),
        notifier,
        log,
        sources: [newsSource],
      },
      run.id,
    );
    expect(second.requests).toHaveLength(0);
  });
});

describe("duplicate detection (P1-T08)", () => {
  it("scores near-identical titles high and different ones low", () => {
    expect(
      titleSimilarity("The Little Star Who Was Afraid of the Dark", "Little Star Afraid of the Dark"),
    ).toBeGreaterThan(0.6);
    expect(titleSimilarity("Moon Rabbit Counts to Ten", "The River and the Thirsty Village")).toBe(0);
  });

  it("also drops repeats within the same answer", () => {
    const idea = sampleResearchOutput().ideas[0]!;
    const { kept, dropped } = removeDuplicateIdeas(
      [idea, { ...idea, title: "The Sleepy Lantern of Jaipur!" }],
      [],
    );
    expect(kept).toHaveLength(1);
    expect(dropped).toHaveLength(1);
  });
});
