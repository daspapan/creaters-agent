/**
 * Trend sources with recorded responses and failures (P1-T03, P1-T04).
 */
import { describe, expect, it } from "vitest";
import { XMLParser } from "fast-xml-parser";
import { NicheInput } from "@kids/contracts";
import {
  buildQueries,
  collectTrends,
  googleNewsSource,
  parseRssItems,
  redditSource,
  youtubeSource,
  type SourceContext,
  type TrendSource,
} from "./sources";

const niche = NicheInput.parse({
  niche: "Bedtime stories with moral lessons for Indian kids in Hindi and English",
  ageGroups: ["3-5"],
  languages: ["en", "hi"],
  platforms: ["instagram"],
  keywords: ["diwali", "sharing"],
});

const RSS = `<?xml version="1.0"?>
<rss version="2.0"><channel>
  <item><title>Parents turn to bedtime stories this winter</title><link>https://news.example/a</link>
    <pubDate>Mon, 23 Nov 2026 08:00:00 GMT</pubDate><description>&lt;b&gt;Story time&lt;/b&gt; is back</description></item>
  <item><title>Diwali stories about sharing</title><link>https://news.example/b</link></item>
</channel></rss>`;

/** A fake fetch that answers by URL substring. */
function fakeFetch(routes: Record<string, () => Response>): typeof fetch {
  return (async (url: string | URL | Request) => {
    const text = String(url);
    const match = Object.keys(routes).find((key) => text.includes(key));
    if (!match) {
      throw new TypeError(`fetch failed: no route for ${text}`);
    }
    return routes[match]!();
  }) as typeof fetch;
}

function context(fetchFn: typeof fetch, env: NodeJS.ProcessEnv = {}): SourceContext {
  return { niche, queries: buildQueries(niche), fetchFn, env, now: new Date("2026-11-28T12:00:00Z") };
}

describe("buildQueries", () => {
  it("makes short queries from keywords and the niche text", () => {
    const queries = buildQueries(niche);
    expect(queries[0]).toBe("kids story diwali");
    expect(queries).toHaveLength(3);
    expect(queries.every((q) => q.split(" ").length <= 6)).toBe(true);
  });
});

describe("parseRssItems", () => {
  it("reads title, link, date and description", () => {
    const items = parseRssItems(new XMLParser({ ignoreAttributes: false }), RSS, "google_news");
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      title: "Parents turn to bedtime stories this winter",
      url: "https://news.example/a",
      publishedAt: "2026-11-23T08:00:00.000Z",
    });
    expect(items[1]?.publishedAt).toBeUndefined();
  });
});

describe("sources", () => {
  it("google_news searches with the timeframe and region", async () => {
    let requested = "";
    const fetchFn = (async (url: string | URL | Request) => {
      requested = String(url);
      return new Response(RSS, { status: 200 });
    }) as typeof fetch;
    const items = await googleNewsSource.fetch(context(fetchFn));
    expect(items.length).toBeGreaterThan(0);
    expect(decodeURIComponent(requested)).toContain("when:7d");
    expect(requested).toContain("gl=IN");
  });

  it("youtube adds view counts from a second, cheap call", async () => {
    const fetchFn = fakeFetch({
      "/youtube/v3/search": () =>
        Response.json({
          items: [
            {
              id: { videoId: "abc" },
              snippet: { title: "Diwali story for kids", publishedAt: "2026-11-25T00:00:00Z" },
            },
          ],
        }),
      "/youtube/v3/videos": () =>
        Response.json({ items: [{ id: "abc", statistics: { viewCount: "52000" } }] }),
    });
    const items = await youtubeSource.fetch(context(fetchFn, { YOUTUBE_API_KEY: "k" }));
    expect(items).toEqual([
      expect.objectContaining({
        title: "Diwali story for kids",
        url: "https://www.youtube.com/watch?v=abc",
        score: 52000,
      }),
    ]);
  });

  it("reddit never passes adult posts on", async () => {
    const fetchFn = fakeFetch({
      "reddit.com": () =>
        Response.json({
          data: {
            children: [
              { data: { title: "Bedtime routine wins", score: 900 } },
              { data: { title: "nsfw", over_18: true } },
            ],
          },
        }),
    });
    const items = await redditSource.fetch(context(fetchFn, { REDDIT_ENABLED: "true" }));
    expect(items.map((i) => i.title)).not.toContain("nsfw");
    expect(items.length).toBeGreaterThan(0);
  });
});

describe("collectTrends", () => {
  const ok = (name: string, titles: string[]): TrendSource => ({
    name,
    enabled: () => true,
    fetch: async () => titles.map((title) => ({ source: name, title })),
  });
  const broken = (name: string): TrendSource => ({
    name,
    enabled: () => true,
    fetch: async () => {
      throw new Error("500 from upstream");
    },
  });
  const off: TrendSource = { name: "youtube", enabled: () => false, fetch: async () => [] };

  it("keeps going when a source fails, reports skipped ones, removes duplicate titles (P1-T04)", async () => {
    const { items, reports } = await collectTrends(context(fakeFetch({})), [
      ok("google_news", ["A story", "Shared title"]),
      broken("reddit"),
      ok("searxng", ["shared   TITLE", "Another"]),
      off,
    ]);

    expect(items.map((i) => i.title)).toEqual(["A story", "Shared title", "Another"]);
    expect(reports).toEqual(
      expect.arrayContaining([
        { source: "google_news", ok: true, itemCount: 2 },
        { source: "reddit", ok: false, itemCount: 0, error: "500 from upstream" },
        { source: "searxng", ok: true, itemCount: 1 },
        { source: "youtube", ok: false, itemCount: 0, skipped: true },
      ]),
    );
  });

  it("returns an empty list, not an error, when every source fails (P1-T05)", async () => {
    const { items, reports } = await collectTrends(context(fakeFetch({})), [broken("a"), broken("b")]);
    expect(items).toEqual([]);
    expect(reports.every((r) => !r.ok)).toBe(true);
  });
});
