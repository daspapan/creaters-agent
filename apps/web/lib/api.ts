/**
 * Tiny fetch wrapper for the dashboard.
 *
 * All calls go to /api/... on the same origin; next.config.ts forwards them to
 * the TypeScript API. `credentials: "include"` sends the session cookie.
 */

export type ContentStatus =
  | "IDEA"
  | "PENDING_REVIEW"
  | "SCRIPTING"
  | "DRAFT_REVIEW"
  | "PRODUCTION"
  | "ASSET_REVIEW"
  | "READY_TO_SCHEDULE"
  | "APPROVED"
  | "SCHEDULED"
  | "PUBLISHING"
  | "PUBLISHED"
  | "SKIPPED"
  | "DEFERRED"
  | "IN_REVISION"
  | "GUARDRAIL_BLOCKED"
  | "PUBLISH_FAILED"
  | "MANUAL_PUBLISH";

export interface Story {
  id: string;
  title: string;
  ageGroup: "1-3" | "3-5" | "5-8" | null;
  moral: string | null;
  status: ContentStatus;
  version: number;
}

export interface StoryDetail extends Story {
  allowedNext: ContentStatus[];
}

export interface Me {
  id: string;
  email: string;
  displayName: string;
  role: "creator" | "operator";
}

/** Error with the API's { code, message } body attached. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    credentials: "include",
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
  });

  if (response.status === 204) {
    return undefined as T;
  }
  const body = (await response.json().catch(() => ({}))) as { code?: string; message?: string };
  if (!response.ok) {
    throw new ApiError(response.status, body.code ?? "ERROR", body.message ?? response.statusText);
  }
  return body as T;
}

/** Friendly labels for the buttons Ananya sees. */
export const ACTION_LABELS: Partial<Record<ContentStatus, string>> = {
  SCRIPTING: "Approve idea",
  DEFERRED: "Maybe next month",
  SKIPPED: "Skip",
  PRODUCTION: "Approve drafts",
  IN_REVISION: "Ask for a rewrite",
  READY_TO_SCHEDULE: "Approve assets",
  APPROVED: "Approve post",
  PUBLISHED: "Mark as posted",
};

// ---------------------------------------------------------------------------
// Trend research (mirrors packages/contracts/src/research.ts)
// ---------------------------------------------------------------------------

export type AgeGroup = "1-3" | "3-5" | "5-8";
export type Language = "en" | "hi" | "hinglish";
export type Platform = "instagram" | "youtube";
export type StoryFormat = "reel" | "carousel" | "short" | "long_video" | "audio";
export type IdeaDecision = "approve" | "defer" | "skip";

export interface NicheInput {
  niche: string;
  ageGroups: AgeGroup[];
  languages: Language[];
  platforms: Platform[];
  keywords: string[];
  timeframeDays: number;
  region: string;
}

export interface TrendItem {
  source: string;
  title: string;
  url?: string;
  publishedAt?: string;
  snippet?: string;
  score?: number;
}

export interface StoryIdea {
  title: string;
  ageGroup: AgeGroup;
  moral: string;
  format: StoryFormat;
  language: Language;
  hook: string;
  whyItWorks: string;
  trendTopic: string;
}

export interface ResearchResult {
  summary: string;
  trends: Array<{
    topic: string;
    whyNow: string;
    momentum: "rising" | "steady" | "seasonal";
    evidence: number[];
  }>;
  ideas: StoryIdea[];
  hooks: string[];
  hashtagSets: Array<{ name: string; tags: string[] }>;
  formatMix: Array<{ format: StoryFormat; percent: number; reason: string }>;
  avoid: string[];
  items: TrendItem[];
  sources: Array<{ source: string; ok: boolean; itemCount: number; error?: string; skipped?: boolean }>;
  degraded: boolean;
  droppedDuplicates: string[];
  decisions: Record<string, { decision: IdeaDecision; storyId: string }>;
}

export interface ResearchRun {
  id: string;
  status: "queued" | "running" | "succeeded" | "failed";
  niche: NicheInput;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  ideaCount: number;
  model?: string | null;
  result?: ResearchResult | null;
}
