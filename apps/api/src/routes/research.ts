/**
 * Trend research routes (the "Research trends" button).
 *
 *   POST /research                               start a run from the niche form   (any signed-in user)
 *   GET  /research                               recent runs, newest first          (any signed-in user)
 *   GET  /research/:id                           one run with its full result       (any signed-in user)
 *   POST /research/:id/ideas/:index/decision     approve / defer / skip an idea     (creator only)
 */

import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { IdeaDecision, NicheInput, ResearchResult, ResearchStatus } from "@kids/contracts";
import { createResearch, decideIdea, getResearch, listResearch } from "@kids/db";
import type { AppDeps } from "../server";

const RunSummary = z.object({
  id: z.string(),
  status: ResearchStatus,
  niche: NicheInput,
  error: z.string().nullable(),
  createdAt: z.date(),
  finishedAt: z.date().nullable(),
  ideaCount: z.number(),
});

const RunDetail = RunSummary.extend({
  model: z.string().nullable(),
  promptVersion: z.string().nullable(),
  result: ResearchResult.nullable(),
});

type Row = Awaited<ReturnType<typeof getResearch>>;

function toSummary(row: Row) {
  const result = row.result as ResearchResult | null;
  return {
    id: row.id,
    status: row.status,
    niche: row.niche as NicheInput,
    error: row.error,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt,
    ideaCount: result?.ideas.length ?? 0,
  };
}

export const researchRoutes =
  (deps: AppDeps): FastifyPluginAsyncZod =>
  async (app) => {
    app.post(
      "/research",
      {
        // A research run keeps the Mac's GPU busy for a minute or two: allow a few per minute.
        config: { rateLimit: { max: 3, timeWindow: "1 minute" } },
        schema: { tags: ["research"], body: NicheInput, response: { 202: RunSummary } },
      },
      async (request, reply) => {
        const user = request.user!;
        const run = await createResearch(deps.db, {
          niche: request.body,
          requestedBy: user.id,
          actorType: user.role,
        });
        return reply.code(202).send(toSummary(run));
      },
    );

    app.get(
      "/research",
      { schema: { tags: ["research"], response: { 200: z.array(RunSummary) } } },
      async () => (await listResearch(deps.db)).map(toSummary),
    );

    app.get(
      "/research/:id",
      {
        schema: {
          tags: ["research"],
          params: z.object({ id: z.uuid() }),
          response: { 200: RunDetail },
        },
      },
      async (request) => {
        const row = await getResearch(deps.db, request.params.id);
        return {
          ...toSummary(row),
          model: row.model,
          promptVersion: row.promptVersion,
          result: (row.result as ResearchResult | null) ?? null,
        };
      },
    );

    app.post(
      "/research/:id/ideas/:index/decision",
      {
        config: { auth: "creator" }, // only Ananya turns ideas into stories
        schema: {
          tags: ["research"],
          params: z.object({ id: z.uuid(), index: z.coerce.number().int().min(0).max(20) }),
          body: z.object({ decision: IdeaDecision }),
          response: {
            200: z.object({ storyId: z.string(), decision: IdeaDecision, alreadyDecided: z.boolean() }),
          },
        },
      },
      async (request) =>
        decideIdea(deps.db, {
          researchId: request.params.id,
          index: request.params.index,
          decision: request.body.decision,
          userId: request.user!.id,
        }),
    );
  };
