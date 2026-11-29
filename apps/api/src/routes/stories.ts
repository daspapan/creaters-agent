/**
 * Stories: list, read, and change status.
 *
 * Status changes always go through transitionStory() in @kids/db, which checks
 * the state machine, locks the row, writes the audit log and the outbox event.
 */

import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { CONTENT_STATUSES, ForbiddenTransitionError, nextStatusesFor } from "@kids/core";
import { getStory, listStories, recordAudit, transitionStory } from "@kids/db";
import { counter, METRICS, withSpan } from "@kids/telemetry";
import type { AppDeps } from "../server";

const StoryView = z.object({
  id: z.string(),
  title: z.string(),
  ageGroup: z.enum(["1-3", "3-5", "5-8"]).nullable(),
  moral: z.string().nullable(),
  language: z.enum(["en", "hi", "hinglish"]),
  weekNo: z.number().nullable(),
  status: z.enum(CONTENT_STATUSES),
  version: z.number(),
  updatedAt: z.date(),
});

const transitionsCounter = counter(METRICS.statusTransitions, "Story status changes");

export const storyRoutes =
  (deps: AppDeps): FastifyPluginAsyncZod =>
  async (app) => {
    app.get("/stories", { schema: { tags: ["stories"], response: { 200: z.array(StoryView) } } }, async () =>
      listStories(deps.db),
    );

    app.get(
      "/stories/:id",
      {
        schema: {
          tags: ["stories"],
          params: z.object({ id: z.string() }),
          response: {
            200: StoryView.extend({
              /** Statuses the signed-in user may move this story to (drives the buttons in the UI). */
              allowedNext: z.array(z.enum(CONTENT_STATUSES)),
            }),
          },
        },
      },
      async (request) => {
        const story = await getStory(deps.db, request.params.id);
        return { ...story, allowedNext: nextStatusesFor(story.status, request.user!.role) };
      },
    );

    app.post(
      "/stories/:id/transition",
      {
        schema: {
          tags: ["stories"],
          params: z.object({ id: z.string() }),
          body: z.object({
            to: z.enum(CONTENT_STATUSES),
            /** The version the page was showing. Protects against two tabs approving at once. */
            expectedVersion: z.number().int().positive(),
            note: z.string().max(2000).optional(),
          }),
          response: { 200: StoryView },
        },
      },
      async (request) => {
        const user = request.user!;
        const { to, expectedVersion, note } = request.body;

        try {
          const updated = await withSpan(
            "story.transition",
            { "story.id": request.params.id, "story.to": to, actor: user.role },
            () =>
              transitionStory(deps.db, {
                storyId: request.params.id,
                to,
                actor: user.role, // a dashboard user acts as their role: creator or operator
                actorId: user.id,
                expectedVersion,
                note,
              }),
          );
          transitionsCounter.add(1, { to, actor: user.role });
          return updated;
        } catch (error) {
          // A refused permission is worth recording: it is either a bug or someone poking around (P0-T07).
          if (error instanceof ForbiddenTransitionError) {
            await recordAudit(deps.db, {
              actorType: user.role,
              actorId: user.id,
              action: "story.transition_denied",
              entityType: "story",
              entityId: request.params.id,
              after: { to, reason: error.message },
            });
          }
          throw error;
        }
      },
    );
  };
