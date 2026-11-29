/**
 * Database schema (Drizzle ORM, PostgreSQL 16 + pgvector).
 *
 * The first tables mirror the sheets of KidsContent_Agent_Tracker.xlsx one-for-one:
 *
 *   Tracker sheet          Table
 *   --------------------   ----------------
 *   Content Calendar    -> story, weekly_brief
 *   Draft Tracker       -> draft
 *   Publishing Schedule -> post
 *   Performance Metrics -> metric_snapshot
 *   Brand Pipeline      -> brand            (used from Phase 6)
 *   Content Library     -> library_item     (used from Phase 7)
 *
 * The rest support the system itself: users and sessions, render jobs on the
 * Windows laptop, the knowledge base, the outbox and the append-only audit log.
 *
 * After changing this file run `pnpm --filter @kids/db generate` to create a new
 * SQL migration in packages/db/migrations, and commit that file too.
 */

import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import { CONTENT_STATUSES } from "@kids/core";

// ---------------------------------------------------------------------------
// Enums. Postgres rejects any value outside these lists, a second line of defence
// behind the TypeScript types.
// ---------------------------------------------------------------------------

export const contentStatusEnum = pgEnum("content_status", CONTENT_STATUSES);
export const userRoleEnum = pgEnum("user_role", ["creator", "operator"]);
export const actorTypeEnum = pgEnum("actor_type", ["creator", "operator", "system"]);
export const ageGroupEnum = pgEnum("age_group", ["1-3", "3-5", "5-8"]);
export const languageEnum = pgEnum("content_language", ["en", "hi", "hinglish"]);
export const platformEnum = pgEnum("platform", ["instagram", "youtube", "spotify"]);
export const draftFormatEnum = pgEnum("draft_format", ["story", "reel", "carousel", "caption", "audio"]);
export const reviewStateEnum = pgEnum("review_state", ["pending", "approved", "rejected"]);
export const renderStatusEnum = pgEnum("render_status", [
  "queued",
  "running",
  "uploading",
  "succeeded",
  "failed",
]);

export const researchStatusEnum = pgEnum("research_status", ["queued", "running", "succeeded", "failed"]);

/** created_at / updated_at columns used by most tables. */
const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

// ---------------------------------------------------------------------------
// People and sign-in
// ---------------------------------------------------------------------------

/** Dashboard users. In practice: Ananya (creator) and the operator. */
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  displayName: text("display_name").notNull(),
  role: userRoleEnum("role").notNull(),
  /** scrypt hash, format "scrypt$<salt>$<hash>" (see apps/api/src/auth/password.ts). */
  passwordHash: text("password_hash").notNull(),
  /** Base32 TOTP secret for the authenticator app. Required for every user. */
  totpSecret: text("totp_secret").notNull(),
  ...timestamps,
});

/**
 * Login sessions. We store only a sha256 of the session token, never the token
 * itself, so a database leak does not leak usable sessions.
 */
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(), // sha256(token) in hex
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("sessions_user_idx").on(table.userId)],
);

// ---------------------------------------------------------------------------
// Layer 1: ideas and the weekly brief (tracker: Content Calendar)
// ---------------------------------------------------------------------------

export const trendSnapshots = pgTable("trend_snapshot", {
  id: uuid("id").primaryKey().defaultRandom(),
  source: text("source").notNull(), // e.g. "instagram_insights", "reddit", "rss"
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  objectKey: text("object_key").notNull(), // raw response in S3 storage: raw/trends/YYYY-MM-DD/...
  summary: jsonb("summary"),
  degraded: boolean("degraded").notNull().default(false),
});

export const weeklyBriefs = pgTable(
  "weekly_brief",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    weekStart: date("week_start").notNull(), // Monday of the week, IST
    status: text("status").notNull().default("PENDING_REVIEW"),
    promptVersion: text("prompt_version"),
    model: text("model"),
    ...timestamps,
  },
  // One brief per week. A second Sunday run becomes a no-op (test P1-T02).
  (table) => [uniqueIndex("weekly_brief_week_uq").on(table.weekStart)],
);

/**
 * One press of the "Research trends" button: the niche Ananya entered, and the
 * trends, ideas, hooks and hashtags the agent found. `result` follows the
 * ResearchResult schema in @kids/contracts.
 */
export const trendResearch = pgTable(
  "trend_research",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    status: researchStatusEnum("status").notNull().default("queued"),
    niche: jsonb("niche").notNull(), // NicheInput
    result: jsonb("result"), // ResearchResult, when succeeded
    error: text("error"),
    model: text("model"),
    promptVersion: text("prompt_version"),
    requestedBy: uuid("requested_by").references(() => users.id),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [index("trend_research_created_idx").on(table.createdAt)],
);

/** One story idea and everything made from it. Ids follow the tracker: ST-001, ST-002... */
export const stories = pgTable(
  "story",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    ageGroup: ageGroupEnum("age_group"),
    moral: text("moral"),
    language: languageEnum("language").notNull().default("en"),
    weekNo: integer("week_no"),
    status: contentStatusEnum("status").notNull().default("IDEA"),
    briefId: uuid("brief_id").references(() => weeklyBriefs.id),
    /** The research run the idea came from, when created from the "Research trends" page. */
    researchId: uuid("research_id").references(() => trendResearch.id),
    /** Bumped on every change. Used for optimistic locking (test P2-T12). */
    version: integer("version").notNull().default(1),
    ...timestamps,
  },
  (table) => [index("story_status_idx").on(table.status)],
);

// ---------------------------------------------------------------------------
// Layer 2: drafts (tracker: Draft Tracker)
// ---------------------------------------------------------------------------

export const drafts = pgTable(
  "draft",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storyId: text("story_id")
      .notNull()
      .references(() => stories.id),
    format: draftFormatEnum("format").notNull(),
    version: integer("version").notNull().default(1),
    objectKey: text("object_key").notNull(), // S3 storage: drafts/YYYY-MM-DD/story-id/format-vN.md
    guardrailVerdict: jsonb("guardrail_verdict"),
    reviewState: reviewStateEnum("review_state").notNull().default("pending"),
    revisionNote: text("revision_note"),
    promptHash: text("prompt_hash"),
    model: text("model"),
    ...timestamps,
  },
  (table) => [uniqueIndex("draft_story_format_version_uq").on(table.storyId, table.format, table.version)],
);

// ---------------------------------------------------------------------------
// Layer 3: images rendered on the Windows laptop, and other assets
// ---------------------------------------------------------------------------

/** One request to the render gateway. The id is sent as `renderId` (idempotency key). */
export const renderJobs = pgTable(
  "render_job",
  {
    id: text("id").primaryKey(),
    storyId: text("story_id").references(() => stories.id),
    workflowId: text("workflow_id").notNull(),
    workflowSha256: text("workflow_sha256").notNull(),
    status: renderStatusEnum("status").notNull().default("queued"),
    request: jsonb("request").notNull(), // the RenderRequest we sent (without URLs' signatures)
    result: jsonb("result"), // the last RenderJobView we received
    attempts: integer("attempts").notNull().default(0),
    ...timestamps,
  },
  (table) => [index("render_job_status_idx").on(table.status)],
);

export const assets = pgTable("asset", {
  id: uuid("id").primaryKey().defaultRandom(),
  storyId: text("story_id")
    .notNull()
    .references(() => stories.id),
  /** thumb_1x1, cover_4x5, cover_9x16, yt_thumb, carousel_1..6, srt, video_final */
  kind: text("kind").notNull(),
  objectKey: text("object_key").notNull(),
  sha256: text("sha256").notNull(),
  bytes: integer("bytes"),
  seed: integer("seed"),
  workflowId: text("workflow_id"),
  workflowSha256: text("workflow_sha256"),
  renderJobId: text("render_job_id").references(() => renderJobs.id),
  reviewState: reviewStateEnum("review_state").notNull().default("pending"),
  ...timestamps,
});

// ---------------------------------------------------------------------------
// Layer 4: posts and metrics (tracker: Publishing Schedule, Performance Metrics)
// ---------------------------------------------------------------------------

/** One post on one platform. Ids follow the tracker: PUB-001, PUB-002... */
export const posts = pgTable(
  "post",
  {
    id: text("id").primaryKey(),
    storyId: text("story_id")
      .notNull()
      .references(() => stories.id),
    platform: platformEnum("platform").notNull(),
    format: text("format").notNull(), // "Reel (60s)", "Carousel", "YouTube Short"...
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    caption: text("caption"),
    hashtagCount: integer("hashtag_count").notNull().default(0),
    status: contentStatusEnum("status").notNull().default("READY_TO_SCHEDULE"),
    /** contentHash() of what Ananya approved. The publisher re-checks it (test P4-T02). */
    approvedContentHash: text("approved_content_hash"),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    platformMediaId: text("platform_media_id"),
    url: text("url"),
    /** Same key on every retry, so a post can never go out twice (test P4-T06). */
    idempotencyKey: text("idempotency_key").notNull().unique(),
    version: integer("version").notNull().default(1),
    ...timestamps,
  },
  (table) => [index("post_status_idx").on(table.status)],
);

export const metricSnapshots = pgTable(
  "metric_snapshot",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    postId: text("post_id")
      .notNull()
      .references(() => posts.id),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
    views: integer("views").notNull().default(0),
    likes: integer("likes").notNull().default(0),
    comments: integer("comments").notNull().default(0),
    sharesSaves: integer("shares_saves").notNull().default(0),
    followerDelta: integer("follower_delta").notNull().default(0),
    /** Percent, computed by engagementRatePercent() in @kids/core. */
    engagementRate: numeric("engagement_rate", { precision: 6, scale: 2, mode: "number" }),
    aiNote: text("ai_note"),
  },
  (table) => [index("metric_post_time_idx").on(table.postId, table.capturedAt)],
);

export const comments = pgTable(
  "comment",
  {
    id: text("id").primaryKey(), // platform comment id
    postId: text("post_id")
      .notNull()
      .references(() => posts.id),
    platform: platformEnum("platform").notNull(),
    author: text("author"),
    text: text("text").notNull(),
    category: text("category"),
    draftReply: text("draft_reply"),
    replyState: reviewStateEnum("reply_state").notNull().default("pending"),
    repliedAt: timestamp("replied_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [index("comment_post_idx").on(table.postId)],
);

export const audienceWindows = pgTable(
  "audience_window",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    platform: platformEnum("platform").notNull(),
    weekday: integer("weekday").notNull(), // 0 = Sunday ... 6 = Saturday, IST
    hour: integer("hour").notNull(), // 0-23, IST
    score: real("score").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("audience_window_uq").on(table.platform, table.weekday, table.hour)],
);

// ---------------------------------------------------------------------------
// Knowledge base: brand voice, past stories, character specs (Phase 1+)
// ---------------------------------------------------------------------------

export const kbChunks = pgTable("kb_chunk", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceType: text("source_type").notNull(), // voice_doc | story | character_spec | vocabulary
  sourceId: text("source_id"),
  text: text("text").notNull(),
  /** bge-m3 embeddings have 1024 dimensions. */
  embedding: vector("embedding", { dimensions: 1024 }),
  metadata: jsonb("metadata"),
  ...timestamps,
});

// ---------------------------------------------------------------------------
// Future layers, created now so seeding the tracker needs no later migration
// ---------------------------------------------------------------------------

export const brands = pgTable("brand", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  category: text("category"),
  nicheFitScore: numeric("niche_fit_score", { precision: 3, scale: 1, mode: "number" }),
  firstContactDate: date("first_contact_date"),
  pipelineStatus: text("pipeline_status").notNull().default("RESEARCH"),
  dealValueInr: integer("deal_value_inr"),
  commissionPercent: numeric("commission_percent", { precision: 5, scale: 2, mode: "number" }),
  nextFollowUpDue: date("next_follow_up_due"),
  notes: text("notes"),
  ...timestamps,
});

export const libraryItems = pgTable("library_item", {
  id: uuid("id").primaryKey().defaultRandom(),
  storyId: text("story_id")
    .notNull()
    .references(() => stories.id),
  repurposed: boolean("repurposed").notNull().default(false),
  repurposeIdeas: text("repurpose_ideas"),
  costInr: numeric("cost_inr", { precision: 8, scale: 2, mode: "number" }),
  ...timestamps,
});

// ---------------------------------------------------------------------------
// Plumbing: outbox and audit log
// ---------------------------------------------------------------------------

/**
 * Transactional outbox.
 *
 * When a story changes status we insert an event here IN THE SAME TRANSACTION.
 * A small relay (apps/workers/src/outbox-relay.ts) moves unpublished events into
 * BullMQ. If the API crashes right after commit, the event is still here and the
 * job still runs exactly once (test P2-T01).
 */
export const outbox = pgTable(
  "outbox",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    topic: text("topic").notNull(), // e.g. "story.status_changed"
    payload: jsonb("payload").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (table) => [
    index("outbox_unpublished_idx")
      .on(table.id)
      .where(sql`published_at IS NULL`),
  ],
);

/**
 * Append-only audit log ("who did what, when").
 *
 * A database trigger (migration 0001) rejects UPDATE and DELETE on this table,
 * for every role, so history cannot be rewritten (test P0-T11).
 */
export const auditEvents = pgTable(
  "audit_event",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actorType: actorTypeEnum("actor_type").notNull(),
    actorId: text("actor_id"), // user id, or worker name for "system"
    action: text("action").notNull(), // e.g. "story.transition", "auth.login_failed"
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    traceId: text("trace_id"),
  },
  (table) => [index("audit_entity_idx").on(table.entityType, table.entityId)],
);
