/**
 * Content status state machine.
 *
 * Every story moves through the same lifecycle, from an idea in the weekly brief
 * to a published post. This file is the ONLY place that decides which moves are
 * allowed and who may make them. The API, the workers and the tests all call
 * `assertTransition()` instead of changing a status directly.
 *
 * Why so strict? The governing rule of the project is "nothing is published
 * without Ananya's approval". Encoding that rule here (only the `creator` role can
 * move a story to APPROVED) means a bug elsewhere cannot skip the approval step.
 */

import { ForbiddenTransitionError, InvalidTransitionError } from "./errors";

/** All statuses a story can be in. Main path first, side exits after. */
export const CONTENT_STATUSES = [
  // Main path, in order
  "IDEA",
  "PENDING_REVIEW",
  "SCRIPTING",
  "DRAFT_REVIEW",
  "PRODUCTION",
  "ASSET_REVIEW",
  "READY_TO_SCHEDULE",
  "APPROVED",
  "SCHEDULED",
  "PUBLISHING",
  "PUBLISHED",
  // Side exits
  "SKIPPED",
  "DEFERRED",
  "IN_REVISION",
  "GUARDRAIL_BLOCKED",
  "PUBLISH_FAILED",
  "MANUAL_PUBLISH",
] as const;

export type ContentStatus = (typeof CONTENT_STATUSES)[number];

/**
 * Who is asking for the change.
 *  - creator:  Ananya, through the dashboard
 *  - operator: the person who runs the system (fixes stuck jobs, never approves content)
 *  - system:   a background worker
 */
export type Actor = "creator" | "operator" | "system";

/** One allowed move: from -> to, and which actors may make it. */
interface TransitionRule {
  from: ContentStatus;
  to: ContentStatus;
  actors: Actor[];
  /** Plain-English reason, shown in the audit log and handy when reading this table. */
  description: string;
}

/**
 * The full transition table. If a move is not listed here, it is not allowed.
 * Keep it sorted by `from` so it reads top to bottom like the lifecycle.
 */
export const TRANSITIONS: readonly TransitionRule[] = [
  // Layer 1: weekly brief
  { from: "IDEA", to: "PENDING_REVIEW", actors: ["system"], description: "Idea added to the weekly brief" },
  { from: "PENDING_REVIEW", to: "SCRIPTING", actors: ["creator"], description: "Ananya approved the idea" },
  {
    from: "PENDING_REVIEW",
    to: "DEFERRED",
    actors: ["creator"],
    description: "Ananya marked 'maybe next month'",
  },
  { from: "PENDING_REVIEW", to: "SKIPPED", actors: ["creator"], description: "Ananya skipped the idea" },
  {
    from: "DEFERRED",
    to: "PENDING_REVIEW",
    actors: ["creator", "system"],
    description: "Deferred idea back in a brief",
  },

  // Layer 2: scripting
  {
    from: "SCRIPTING",
    to: "DRAFT_REVIEW",
    actors: ["system"],
    description: "Drafts generated and passed guardrails",
  },
  {
    from: "SCRIPTING",
    to: "GUARDRAIL_BLOCKED",
    actors: ["system"],
    description: "A draft failed a guardrail check",
  },
  {
    from: "SCRIPTING",
    to: "IN_REVISION",
    actors: ["system"],
    description: "Generation failed after retries",
  },
  {
    from: "GUARDRAIL_BLOCKED",
    to: "SCRIPTING",
    actors: ["creator", "operator"],
    description: "Regenerate after a block",
  },
  {
    from: "GUARDRAIL_BLOCKED",
    to: "SKIPPED",
    actors: ["creator"],
    description: "Story dropped after a block",
  },
  { from: "DRAFT_REVIEW", to: "PRODUCTION", actors: ["creator"], description: "Ananya approved all drafts" },
  {
    from: "DRAFT_REVIEW",
    to: "IN_REVISION",
    actors: ["creator"],
    description: "Ananya asked for a regeneration",
  },
  { from: "DRAFT_REVIEW", to: "SKIPPED", actors: ["creator"], description: "Story dropped at draft review" },
  {
    from: "IN_REVISION",
    to: "SCRIPTING",
    actors: ["creator", "operator", "system"],
    description: "Regeneration started",
  },

  // Layer 3: production
  { from: "PRODUCTION", to: "ASSET_REVIEW", actors: ["system"], description: "All assets rendered" },
  {
    from: "ASSET_REVIEW",
    to: "READY_TO_SCHEDULE",
    actors: ["creator"],
    description: "Ananya approved the assets",
  },
  {
    from: "ASSET_REVIEW",
    to: "PRODUCTION",
    actors: ["creator"],
    description: "Ananya asked for a re-render",
  },

  // Layer 4: approval and publishing
  {
    from: "READY_TO_SCHEDULE",
    to: "APPROVED",
    actors: ["creator"],
    description: "Ananya approved the final post",
  },
  {
    from: "APPROVED",
    to: "SCHEDULED",
    actors: ["system"],
    description: "Publish job queued for the chosen slot",
  },
  { from: "APPROVED", to: "READY_TO_SCHEDULE", actors: ["creator"], description: "Ananya withdrew approval" },
  { from: "SCHEDULED", to: "PUBLISHING", actors: ["system"], description: "Publish job started" },
  {
    from: "SCHEDULED",
    to: "READY_TO_SCHEDULE",
    actors: ["creator"],
    description: "Ananya cancelled the schedule",
  },
  {
    from: "PUBLISHING",
    to: "PUBLISHED",
    actors: ["system"],
    description: "Platform confirmed the post is live",
  },
  { from: "PUBLISHING", to: "PUBLISH_FAILED", actors: ["system"], description: "Platform call failed" },
  { from: "PUBLISH_FAILED", to: "PUBLISHING", actors: ["system"], description: "Retrying with backoff" },
  {
    from: "PUBLISH_FAILED",
    to: "MANUAL_PUBLISH",
    actors: ["system", "operator"],
    description: "Retries exhausted",
  },
  { from: "MANUAL_PUBLISH", to: "PUBLISHED", actors: ["creator"], description: "Ananya posted it by hand" },
];

/** Statuses with no way out. */
export const TERMINAL_STATUSES: readonly ContentStatus[] = ["PUBLISHED", "SKIPPED"];

/** Find the rule for a move, or undefined if the move is not in the table. */
export function findTransition(from: ContentStatus, to: ContentStatus): TransitionRule | undefined {
  return TRANSITIONS.find((rule) => rule.from === from && rule.to === to);
}

/** True when `actor` is allowed to move a story from `from` to `to`. */
export function canTransition(from: ContentStatus, to: ContentStatus, actor: Actor): boolean {
  const rule = findTransition(from, to);
  if (!rule) {
    return false;
  }
  return rule.actors.includes(actor);
}

/**
 * Throw if the move is not allowed. Returns the matching rule so callers can
 * write its description into the audit log.
 *
 * Two different errors, because they mean different things to the caller:
 *  - InvalidTransitionError:  the move does not exist at all (a bug, HTTP 409)
 *  - ForbiddenTransitionError: the move exists, but not for this actor (HTTP 403)
 */
export function assertTransition(from: ContentStatus, to: ContentStatus, actor: Actor): TransitionRule {
  const rule = findTransition(from, to);
  if (!rule) {
    throw new InvalidTransitionError(from, to);
  }
  if (!rule.actors.includes(actor)) {
    throw new ForbiddenTransitionError(from, to, actor);
  }
  return rule;
}

/** Statuses this actor can move to from `from`. Used to show buttons in the dashboard. */
export function nextStatusesFor(from: ContentStatus, actor: Actor): ContentStatus[] {
  return TRANSITIONS.filter((rule) => rule.from === from && rule.actors.includes(actor)).map(
    (rule) => rule.to,
  );
}

/** Type guard for values coming from the outside world (HTTP bodies, DB rows). */
export function isContentStatus(value: unknown): value is ContentStatus {
  return typeof value === "string" && (CONTENT_STATUSES as readonly string[]).includes(value);
}
