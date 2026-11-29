/**
 * The research job behind the "Research trends" button.
 *
 *   1. read the niche Ananya entered
 *   2. search the trend sources (in parallel, each may fail on its own)
 *   3. add her own best-performing posts ("what already works for us")
 *   4. ask Ollama for structured results: trends, 10 ideas, hooks, hashtags, format mix
 *   5. drop ideas that repeat existing stories, tidy hashtags and evidence links
 *   6. save the result and push "Research ready" to her phone
 *
 * If the model fails, the run is marked failed with a readable reason and she
 * can press the button again. Nothing here creates stories: that only happens
 * when she approves an idea.
 */

import { desc, eq } from "drizzle-orm";
import {
  LlmResearchOutput,
  NicheInput,
  type ResearchResult,
  type SourceReport,
  type StoryIdea,
  type TrendItem,
} from "@kids/contracts";
import {
  existingStoryTitles,
  getResearch,
  markResearchFailed,
  markResearchRunning,
  metricSnapshots,
  posts,
  saveResearchResult,
  stories,
  type Database,
} from "@kids/db";
import { RESEARCH_PROMPT_VERSION, buildResearchMessages, type OllamaClient } from "@kids/llm";
import type { Logger } from "@kids/telemetry";
import type { Notifier } from "../notify";
import { EXTERNAL_SOURCES, buildQueries, collectTrends, type TrendSource } from "./sources";

export interface ResearchDeps {
  db: Database;
  llm: Pick<OllamaClient, "chatJson" | "model">;
  notifier: Notifier;
  log: Logger;
  fetchFn?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  sources?: TrendSource[];
}

export async function runResearch(deps: ResearchDeps, researchId: string): Promise<void> {
  const run = await getResearch(deps.db, researchId);
  if (run.status === "succeeded") {
    deps.log.info({ research_id: researchId }, "research already finished; nothing to do");
    return; // the job ran twice (retry after a crash): keep the first result
  }

  await markResearchRunning(deps.db, researchId);

  try {
    const niche = NicheInput.parse(run.niche);

    // Steps 2 and 3: outside sources + our own history.
    const { items, reports } = await collectTrends(
      {
        niche,
        queries: buildQueries(niche),
        fetchFn: deps.fetchFn ?? fetch,
        env: deps.env ?? process.env,
        now: deps.now?.() ?? new Date(),
      },
      deps.sources ?? EXTERNAL_SOURCES,
    );
    const ownPosts = await ownTopPosts(deps.db);
    items.push(...ownPosts);
    reports.push({ source: "own_posts", ok: true, itemCount: ownPosts.length });

    const outsideWorked = reports.some(
      (report) => report.ok && report.source !== "own_posts" && report.itemCount > 0,
    );
    if (!outsideWorked) {
      deps.log.warn(
        { research_id: researchId, reports },
        "no outside trend source worked; using our own history only",
      );
    }

    // Step 4: ask the model.
    const titles = await existingStoryTitles(deps.db);
    const answer = await deps.llm.chatJson(
      LlmResearchOutput,
      buildResearchMessages({ niche, items, existingTitles: titles }),
      RESEARCH_PROMPT_VERSION,
    );

    // Step 5: tidy up.
    const { kept, dropped } = removeDuplicateIdeas(answer.data.ideas, titles);
    const result: ResearchResult = {
      ...answer.data,
      ideas: kept,
      trends: answer.data.trends.map((trend) => ({
        ...trend,
        evidence: trend.evidence.filter((index) => index < items.length), // no links to items that do not exist
      })),
      hashtagSets: answer.data.hashtagSets.map((set) => ({
        ...set,
        tags: [...new Set(set.tags.map((tag) => (tag.startsWith("#") ? tag : `#${tag}`)))],
      })),
      items,
      sources: reports,
      degraded: !outsideWorked,
      droppedDuplicates: dropped,
      decisions: {},
    };

    // Step 6: save and tell Ananya.
    await saveResearchResult(deps.db, researchId, result, {
      model: answer.model,
      promptVersion: RESEARCH_PROMPT_VERSION,
    });
    await deps.notifier.send(
      "Trend research ready",
      `${kept.length} story ideas and ${result.trends.length} trends are waiting for you.${result.degraded ? " (Based on your own posts only: outside sources were unavailable.)" : ""}`,
    );
    deps.log.info(
      { research_id: researchId, ideas: kept.length, degraded: result.degraded },
      "research finished",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await markResearchFailed(deps.db, researchId, message);
    await deps.notifier.send(
      "Trend research failed",
      `${message} Press "Research trends" to try again.`,
      "high",
    );
    deps.log.error({ research_id: researchId, err: error }, "research failed");
  }
}

/** Ananya's five best posts by engagement, as trend items ("this already works"). */
async function ownTopPosts(db: Database): Promise<TrendItem[]> {
  const rows = await db
    .select({
      title: stories.title,
      platform: posts.platform,
      format: posts.format,
      engagementRate: metricSnapshots.engagementRate,
      capturedAt: metricSnapshots.capturedAt,
    })
    .from(metricSnapshots)
    .innerJoin(posts, eq(posts.id, metricSnapshots.postId))
    .innerJoin(stories, eq(stories.id, posts.storyId))
    .orderBy(desc(metricSnapshots.engagementRate))
    .limit(5);

  return rows.map((row) => ({
    source: "own_posts",
    title: `Our ${row.platform} ${row.format}: "${row.title}"`,
    publishedAt: row.capturedAt.toISOString(),
    snippet: `Engagement rate ${row.engagementRate ?? 0}%`,
    score: row.engagementRate ?? 0,
  }));
}

/** Lower-case words of 3+ letters, for a rough "same title?" comparison. */
function titleWords(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((word) => word.length >= 3 && !["the", "and", "who", "her", "his", "was"].includes(word)),
  );
}

/** Share of words two titles have in common (Jaccard similarity, 0 to 1). */
export function titleSimilarity(a: string, b: string): number {
  const left = titleWords(a);
  const right = titleWords(b);
  if (left.size === 0 || right.size === 0) {
    return 0;
  }
  let common = 0;
  for (const word of left) {
    if (right.has(word)) common += 1;
  }
  return common / (left.size + right.size - common);
}

/**
 * Drop ideas whose title is too close to an existing story or to an earlier idea
 * in the same answer (test P1-T08). The embedding-based check comes with the
 * knowledge base; word overlap is enough to catch obvious repeats today.
 */
export function removeDuplicateIdeas(ideas: StoryIdea[], existingTitles: string[], threshold = 0.6) {
  const kept: StoryIdea[] = [];
  const dropped: string[] = [];
  for (const idea of ideas) {
    const compareWith = [...existingTitles, ...kept.map((k) => k.title)];
    const duplicate = compareWith.some((title) => titleSimilarity(idea.title, title) >= threshold);
    if (duplicate) {
      dropped.push(idea.title);
    } else {
      kept.push(idea);
    }
  }
  return { kept, dropped };
}

export type { SourceReport };
