/**
 * Trend sources: where the "Research trends" button looks for what is new.
 *
 * Every source has the same shape: given the niche, return a list of TrendItems.
 * They run in parallel, each with its own timeout, and a failing source never
 * stops the research; it is reported in the "Sources" tab instead (test P1-T04).
 *
 *   google_news  Google News RSS search. No key needed. Always on.
 *   youtube      YouTube Data API search, most viewed recent videos. Needs YOUTUBE_API_KEY.
 *   reddit       Parenting subreddits, top posts of the week. Opt-in: REDDIT_ENABLED=true.
 *   searxng      Your own SearXNG metasearch instance. Opt-in: SEARXNG_URL.
 *   own_posts    Ananya's best recent posts from our database. Always on.
 */

import { XMLParser } from "fast-xml-parser";
import type { NicheInput, SourceReport, TrendItem } from "@kids/contracts";

export interface SourceContext {
  niche: NicheInput;
  queries: string[];
  fetchFn: typeof fetch;
  env: NodeJS.ProcessEnv;
  now: Date;
}

export interface TrendSource {
  name: string;
  /** Return false when the source is not configured; it is then reported as "skipped". */
  enabled(env: NodeJS.ProcessEnv): boolean;
  fetch(context: SourceContext): Promise<TrendItem[]>;
}

const SOURCE_TIMEOUT_MS = 10_000;
const USER_AGENT = "kids-content-agent/0.1 (local research assistant)";

/**
 * Turn the niche form into 1-3 short search queries.
 * Search engines work best with a few words, not a whole paragraph.
 */
export function buildQueries(niche: NicheInput): string[] {
  const queries = new Set<string>();
  for (const keyword of niche.keywords.slice(0, 2)) {
    queries.add(`kids story ${keyword}`);
  }
  // A short version of the niche text: first 6 meaningful words.
  const shortNiche = niche.niche
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
    .slice(0, 6)
    .join(" ");
  if (shortNiche) {
    queries.add(shortNiche);
  }
  if (queries.size === 0) {
    queries.add("kids bedtime stories");
  }
  return [...queries].slice(0, 3);
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "told",
  "about",
  "into",
  "our",
]);

/** fetch() with a timeout and our User-Agent, throwing on non-2xx answers. */
async function getJsonOrText(context: SourceContext, url: string, as: "json" | "text"): Promise<unknown> {
  const response = await context.fetchFn(url, {
    headers: {
      "user-agent": USER_AGENT,
      accept: as === "json" ? "application/json" : "application/rss+xml, text/xml",
    },
    signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`${new URL(url).host} answered ${response.status}`);
  }
  return as === "json" ? response.json() : response.text();
}

// ---------------------------------------------------------------------------- Google News

export const googleNewsSource: TrendSource = {
  name: "google_news",
  enabled: () => true,
  async fetch(context) {
    const parser = new XMLParser({ ignoreAttributes: false });
    const items: TrendItem[] = [];
    // Google News understands "when:7d" to limit results to the last 7 days.
    const language = context.niche.languages.includes("hi") ? "hi" : "en";

    for (const query of context.queries) {
      const params = new URLSearchParams({
        q: `${query} when:${context.niche.timeframeDays}d`,
        hl: `${language}-${context.niche.region}`,
        gl: context.niche.region,
        ceid: `${context.niche.region}:${language}`,
      });
      const xml = (await getJsonOrText(
        context,
        `https://news.google.com/rss/search?${params}`,
        "text",
      )) as string;
      items.push(...parseRssItems(parser, xml, "google_news").slice(0, 8));
    }
    return items;
  },
};

/** Read <item> entries from an RSS feed. Exported for tests. */
export function parseRssItems(parser: XMLParser, xml: string, source: string): TrendItem[] {
  const doc = parser.parse(xml) as { rss?: { channel?: { item?: unknown } } };
  const raw = doc.rss?.channel?.item;
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw) {
    list = [raw]; // a feed with a single item is parsed as an object, not a list
  }
  return list.map((entry) => {
    const item = entry as { title?: unknown; link?: unknown; pubDate?: unknown; description?: unknown };
    const published = item.pubDate ? new Date(String(item.pubDate)) : undefined;
    return {
      source,
      title: String(item.title ?? "").trim(),
      url: item.link ? String(item.link) : undefined,
      publishedAt: published && !Number.isNaN(published.getTime()) ? published.toISOString() : undefined,
      snippet: item.description ? String(item.description) : undefined,
    };
  });
}

// ---------------------------------------------------------------------------- YouTube

export const youtubeSource: TrendSource = {
  name: "youtube",
  enabled: (env) => Boolean(env.YOUTUBE_API_KEY),
  async fetch(context) {
    const key = context.env.YOUTUBE_API_KEY!;
    const publishedAfter = new Date(
      context.now.getTime() - context.niche.timeframeDays * 86_400_000,
    ).toISOString();
    const items: TrendItem[] = [];

    // search.list is the expensive call (its own small daily quota), so only the first query.
    const query = context.queries[0]!;
    const params = new URLSearchParams({
      part: "snippet",
      q: query,
      type: "video",
      order: "viewCount",
      publishedAfter,
      regionCode: context.niche.region,
      relevanceLanguage: context.niche.languages.includes("hi") ? "hi" : "en",
      safeSearch: "strict",
      maxResults: "12",
      key,
    });
    const search = (await getJsonOrText(
      context,
      `https://www.googleapis.com/youtube/v3/search?${params}`,
      "json",
    )) as {
      items?: Array<{
        id?: { videoId?: string };
        snippet?: { title?: string; description?: string; publishedAt?: string };
      }>;
    };

    const videos = (search.items ?? []).filter((video) => video.id?.videoId);
    if (videos.length === 0) {
      return items;
    }

    // videos.list (cheap) gives view counts for all of them in one call.
    const ids = videos.map((video) => video.id!.videoId!).join(",");
    const stats = (await getJsonOrText(
      context,
      `https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids}&key=${key}`,
      "json",
    )) as { items?: Array<{ id: string; statistics?: { viewCount?: string } }> };
    const views = new Map(
      (stats.items ?? []).map((video) => [video.id, Number(video.statistics?.viewCount ?? 0)]),
    );

    for (const video of videos) {
      const id = video.id!.videoId!;
      items.push({
        source: "youtube",
        title: video.snippet?.title ?? "",
        url: `https://www.youtube.com/watch?v=${id}`,
        publishedAt: video.snippet?.publishedAt,
        snippet: video.snippet?.description,
        score: views.get(id),
      });
    }
    return items;
  },
};

// ---------------------------------------------------------------------------- Reddit

const PARENTING_SUBREDDITS = ["Parenting", "Mommit", "daddit", "ChildrensBooks"];

export const redditSource: TrendSource = {
  name: "reddit",
  // Off by default: check Reddit's current API terms before turning it on.
  enabled: (env) => env.REDDIT_ENABLED === "true",
  async fetch(context) {
    const timeWindow = context.niche.timeframeDays <= 7 ? "week" : "month";
    const items: TrendItem[] = [];
    const query = context.queries[0]!;

    for (const subreddit of PARENTING_SUBREDDITS) {
      const params = new URLSearchParams({
        q: query,
        restrict_sr: "1",
        sort: "top",
        t: timeWindow,
        limit: "5",
      });
      const body = (await getJsonOrText(
        context,
        `https://www.reddit.com/r/${subreddit}/search.json?${params}`,
        "json",
      )) as {
        data?: {
          children?: Array<{
            data?: {
              title?: string;
              permalink?: string;
              score?: number;
              created_utc?: number;
              over_18?: boolean;
            };
          }>;
        };
      };

      for (const child of body.data?.children ?? []) {
        const post = child.data;
        if (!post?.title || post.over_18) {
          continue; // never pass adult content to the model
        }
        items.push({
          source: "reddit",
          title: post.title,
          url: post.permalink ? `https://www.reddit.com${post.permalink}` : undefined,
          publishedAt: post.created_utc ? new Date(post.created_utc * 1000).toISOString() : undefined,
          score: post.score,
        });
      }
    }
    return items;
  },
};

// ---------------------------------------------------------------------------- SearXNG

export const searxngSource: TrendSource = {
  name: "searxng",
  enabled: (env) => Boolean(env.SEARXNG_URL),
  async fetch(context) {
    const items: TrendItem[] = [];
    const timeRange = context.niche.timeframeDays <= 7 ? "week" : "month";
    for (const query of context.queries) {
      const params = new URLSearchParams({
        q: query,
        format: "json",
        time_range: timeRange,
        safesearch: "2",
      });
      const body = (await getJsonOrText(context, `${context.env.SEARXNG_URL}/search?${params}`, "json")) as {
        results?: Array<{ title?: string; url?: string; content?: string; publishedDate?: string }>;
      };
      for (const result of (body.results ?? []).slice(0, 8)) {
        items.push({
          source: "searxng",
          title: result.title ?? "",
          url: result.url,
          snippet: result.content,
          publishedAt: result.publishedDate ?? undefined,
        });
      }
    }
    return items;
  },
};

export const EXTERNAL_SOURCES: TrendSource[] = [googleNewsSource, youtubeSource, redditSource, searxngSource];

/**
 * Run every source in parallel. Never throws: failures become SourceReports.
 * Items are de-duplicated by title and capped, so the prompt stays small.
 */
export async function collectTrends(
  context: SourceContext,
  sources: TrendSource[] = EXTERNAL_SOURCES,
  maxItems = 40,
): Promise<{ items: TrendItem[]; reports: SourceReport[] }> {
  const reports: SourceReport[] = [];
  const active = sources.filter((source) => {
    if (source.enabled(context.env)) {
      return true;
    }
    reports.push({ source: source.name, ok: false, itemCount: 0, skipped: true });
    return false;
  });

  const settled = await Promise.allSettled(active.map((source) => source.fetch(context)));

  const seenTitles = new Set<string>();
  const items: TrendItem[] = [];
  settled.forEach((outcome, index) => {
    const source = active[index]!;
    if (outcome.status === "rejected") {
      reports.push({
        source: source.name,
        ok: false,
        itemCount: 0,
        error: String(outcome.reason?.message ?? outcome.reason),
      });
      return;
    }
    let kept = 0;
    for (const item of outcome.value) {
      const key = item.title.toLowerCase().replace(/\s+/g, " ").trim();
      if (!key || seenTitles.has(key)) {
        continue;
      }
      seenTitles.add(key);
      items.push(item);
      kept += 1;
    }
    reports.push({ source: source.name, ok: true, itemCount: kept });
  });

  return { items: items.slice(0, maxItems), reports };
}
