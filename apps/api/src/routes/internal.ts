/**
 * Routes called by the render gateway on the Windows laptop (machine to machine).
 *
 *  POST /internal/render-complete     the gateway reports a finished (or failed) render
 *  POST /internal/render-upload-urls  the gateway asks for fresh upload URLs (originals expired)
 *
 * Both need the shared bearer token and the matching contract version header
 * (checked in plugins/auth-guard.ts).
 */

import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { RefreshUploadUrlsRequest, RefreshUploadUrlsResponse, RenderJobView } from "@kids/contracts";
import { NotFoundError } from "@kids/core";
import { recordAudit, renderJobs } from "@kids/db";
import type { AppDeps } from "../server";

/**
 * What the production worker stores in render_job.request next to the request itself:
 * the S3 storage key and content type of every output, so we can re-sign URLs later.
 */
export const StoredOutputKeys = z.record(z.string(), z.object({ key: z.string(), contentType: z.string() }));

export const internalRoutes =
  (deps: AppDeps): FastifyPluginAsyncZod =>
  async (app) => {
    app.post(
      "/internal/render-complete",
      {
        config: { auth: "internal" },
        schema: { tags: ["internal"], body: RenderJobView, response: { 204: z.null() } },
      },
      async (request, reply) => {
        const view = request.body;

        const updated = await deps.db
          .update(renderJobs)
          .set({ status: view.status, result: view, attempts: view.attempts, updatedAt: new Date() })
          .where(eq(renderJobs.id, view.renderId))
          .returning({ id: renderJobs.id });

        if (updated.length === 0) {
          throw new NotFoundError("Render job", view.renderId);
        }

        await recordAudit(deps.db, {
          actorType: "system",
          actorId: "comfy-gateway",
          action: `render.${view.status}`,
          entityType: "render_job",
          entityId: view.renderId,
          after: { outputs: view.outputs.length, error: view.error, attempts: view.attempts },
        });

        return reply.code(204).send(null);
      },
    );

    app.post(
      "/internal/render-upload-urls",
      {
        config: { auth: "internal" },
        schema: {
          tags: ["internal"],
          body: RefreshUploadUrlsRequest,
          response: { 200: RefreshUploadUrlsResponse },
        },
      },
      async (request) => {
        const { renderId, names } = request.body;

        const rows = await deps.db.select().from(renderJobs).where(eq(renderJobs.id, renderId)).limit(1);
        const job = rows[0];
        if (!job) {
          throw new NotFoundError("Render job", renderId);
        }

        const stored = StoredOutputKeys.parse((job.request as { outputKeys?: unknown }).outputKeys ?? {});
        const outputs = [];
        for (const name of names) {
          const entry = stored[name];
          if (!entry) {
            throw new NotFoundError("Render output", `${renderId}/${name}`);
          }
          const uploadUrl = await deps.storage.presignPut(entry.key, entry.contentType);
          outputs.push({
            name,
            uploadUrl,
            contentType: entry.contentType as "image/png" | "image/jpeg" | "image/webp",
          });
        }
        return { outputs };
      },
    );
  };
