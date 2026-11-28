/**
 * P0-T05: every allowed status transition succeeds, every other pair throws.
 *
 * We loop over ALL (from, to, actor) combinations, so a new status or a typo in
 * the transition table can never slip through untested.
 */
import { describe, expect, it } from "vitest";
import {
  type Actor,
  CONTENT_STATUSES,
  TERMINAL_STATUSES,
  TRANSITIONS,
  assertTransition,
  canTransition,
  findTransition,
  isContentStatus,
  nextStatusesFor,
} from "./status";
import { ForbiddenTransitionError, InvalidTransitionError } from "./errors";

const ACTORS: Actor[] = ["creator", "operator", "system"];

describe("status state machine", () => {
  it("checks every (from, to, actor) combination against the table", () => {
    let checked = 0;

    for (const from of CONTENT_STATUSES) {
      for (const to of CONTENT_STATUSES) {
        for (const actor of ACTORS) {
          const rule = findTransition(from, to);
          const allowed = rule !== undefined && rule.actors.includes(actor);

          expect(canTransition(from, to, actor)).toBe(allowed);

          if (allowed) {
            expect(() => assertTransition(from, to, actor)).not.toThrow();
          } else if (!rule) {
            expect(() => assertTransition(from, to, actor)).toThrow(InvalidTransitionError);
          } else {
            expect(() => assertTransition(from, to, actor)).toThrow(ForbiddenTransitionError);
          }
          checked += 1;
        }
      }
    }

    // 17 statuses x 17 statuses x 3 actors. If this number changes, a status was added.
    expect(checked).toBe(CONTENT_STATUSES.length * CONTENT_STATUSES.length * ACTORS.length);
  });

  it("only the creator can approve a post (the core safety rule)", () => {
    expect(canTransition("READY_TO_SCHEDULE", "APPROVED", "creator")).toBe(true);
    expect(canTransition("READY_TO_SCHEDULE", "APPROVED", "operator")).toBe(false);
    expect(canTransition("READY_TO_SCHEDULE", "APPROVED", "system")).toBe(false);
  });

  it("no rule lets anyone jump straight to PUBLISHING without going through SCHEDULED or a retry", () => {
    const intoPublishing = TRANSITIONS.filter((rule) => rule.to === "PUBLISHING").map((rule) => rule.from);
    expect(intoPublishing.sort()).toEqual(["PUBLISH_FAILED", "SCHEDULED"]);
  });

  it("the transition table has no duplicate moves", () => {
    const keys = TRANSITIONS.map((rule) => `${rule.from}->${rule.to}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("terminal statuses have no way out", () => {
    for (const status of TERMINAL_STATUSES) {
      for (const actor of ACTORS) {
        expect(nextStatusesFor(status, actor)).toEqual([]);
      }
    }
  });

  it("every non-terminal status can be left by someone", () => {
    const nonTerminal = CONTENT_STATUSES.filter((s) => !TERMINAL_STATUSES.includes(s));
    for (const status of nonTerminal) {
      const exits = ACTORS.flatMap((actor) => nextStatusesFor(status, actor));
      expect(exits.length, `${status} is a dead end`).toBeGreaterThan(0);
    }
  });

  it("recognises valid and invalid status strings", () => {
    expect(isContentStatus("APPROVED")).toBe(true);
    expect(isContentStatus("approved")).toBe(false);
    expect(isContentStatus(42)).toBe(false);
  });
});
