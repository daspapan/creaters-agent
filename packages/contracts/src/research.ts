/**
 * Schemas for on-demand trend research (Layer 1: Ideation and Planning).
 *
 * Flow:
 *   1. Ananya fills in the niche form and presses "Research trends"
 *      -> POST /research with a NicheInput
 *   2. A worker searches recent trends, then asks Ollama to turn them into a
 *      ResearchResult (trends, ideas, hooks, hashtags, format mix...)
 *   3. The dashboard shows the result in several views; Ananya approves, defers
 *      or skips each idea -> POST /research/:id/ideas/:index/decision
 */

import { z } from "zod";

export const AgeGroup = z.enum(["1-3", "3-5", "5-8"]);
export const Language = z.enum(["en", "hi", "hinglish"]);
export const ResearchPlatform = z.enum(["instagram", "youtube"]);

/** What Ananya types into the form. */
export const NicheInput = z.object({
  /** Free text, e.g. "Bedtime stories with moral lessons for Indian kids, told in Hindi and English". */
  niche: z.string().trim().min(10, "Describe the niche in at least a sentence").max(1000),
  ageGroups: z.array(AgeGroup).min(1),
  languages: z.array(Language).min(1),
  platforms: z.array(ResearchPlatform).min(1),
  /** Extra search words, e.g. ["diwali", "sharing", "bedtime routine"]. */
  keywords: z.array(z.string().trim().min(2).max(40)).max(10).default([]),
  /** How recent the trends should be. */
  timeframeDays: z.number().int().min(1).max(30).default(7),
  /** Two-letter country code for regional results. */
  region: z.string().length(2).default("IN"),
});
export type NicheInput = z.infer<typeof NicheInput>;

/** One raw item a trend source found (a news article, a video, a post...). */
export const TrendItem = z.object({
  source: z.string(), // "google_news", "youtube", "reddit", "searxng", "own_posts"
  title: z.string(),
  url: z.string().optional(),
  publishedAt: z.string().optional(),
  snippet: z.string().optional(),
  /** Views, upvotes or engagement rate, when the source gives one. */
  score: z.number().optional(),
});
export type TrendItem = z.infer<typeof TrendItem>;

/** How each source did. Shown in the "Sources" tab so Ananya knows what the result is based on. */
export const SourceReport = z.object({
  source: z.string(),
  ok: z.boolean(),
  itemCount: z.number().int().nonnegative(),
  error: z.string().optional(),
  skipped: z.boolean().optional(), // not configured (e.g. no YouTube API key)
});
export type SourceReport = z.infer<typeof SourceReport>;

// ---------------------------------------------------------------------------
// What the LLM must return. Kept flat and simple: small models follow simple
// schemas far more reliably than deep ones.
// ---------------------------------------------------------------------------

export const StoryFormat = z.enum(["reel", "carousel", "short", "long_video", "audio"]);

export const TrendTopic = z.object({
  topic: z.string().min(3).max(120),
  whyNow: z.string().min(5).max(400),
  momentum: z.enum(["rising", "steady", "seasonal"]),
  /** Indexes into the `items` list that support this trend. */
  evidence: z.array(z.number().int().nonnegative()).max(6),
});

export const StoryIdea = z.object({
  title: z.string().min(3).max(120),
  ageGroup: AgeGroup,
  moral: z.string().min(2).max(60),
  format: StoryFormat,
  language: Language,
  /** First line of the Reel or video: what makes a child (and parent) stop scrolling. */
  hook: z.string().min(5).max(200),
  whyItWorks: z.string().min(5).max(300),
  /** Which trend topic inspired it (the topic text). */
  trendTopic: z.string().max(120),
});
export type StoryIdea = z.infer<typeof StoryIdea>;

export const HashtagSet = z.object({
  name: z.string().min(2).max(60), // e.g. "Broad parenting", "Hindi stories", "Niche moral"
  tags: z
    .array(z.string().regex(/^#?[\p{L}\p{N}_]{2,40}$/u))
    .min(3)
    .max(15),
});

export const FormatShare = z.object({
  format: StoryFormat,
  percent: z.number().int().min(0).max(100),
  reason: z.string().max(200),
});

export const LlmResearchOutput = z.object({
  summary: z.string().min(10).max(800),
  trends: z.array(TrendTopic).min(1).max(8),
  ideas: z.array(StoryIdea).min(1).max(12),
  hooks: z.array(z.string().min(5).max(200)).min(1).max(8),
  hashtagSets: z.array(HashtagSet).min(1).max(4),
  formatMix: z.array(FormatShare).min(1).max(5),
  /** Topics to stay away from this week (scary news, unsafe challenges...). */
  avoid: z.array(z.string().max(200)).max(6),
});
export type LlmResearchOutput = z.infer<typeof LlmResearchOutput>;

export const IdeaDecision = z.enum(["approve", "defer", "skip"]);
export type IdeaDecision = z.infer<typeof IdeaDecision>;

/** The full result saved on the research run. */
export const ResearchResult = LlmResearchOutput.extend({
  /** The raw items the LLM saw, so evidence indexes can be shown as links. */
  items: z.array(TrendItem),
  sources: z.array(SourceReport),
  /** True when no outside source worked and the result is based on our own history only. */
  degraded: z.boolean(),
  /** Ideas dropped because they repeat a story we already have. */
  droppedDuplicates: z.array(z.string()),
  /** Ananya's choice per idea index, filled in as she decides. */
  decisions: z.record(z.string(), z.object({ decision: IdeaDecision, storyId: z.string() })).default({}),
});
export type ResearchResult = z.infer<typeof ResearchResult>;

export const ResearchStatus = z.enum(["queued", "running", "succeeded", "failed"]);
export type ResearchStatus = z.infer<typeof ResearchStatus>;
