/**
 * Health checks.
 *
 *  GET /healthz  "is the process alive?"   (Docker restarts the container if this fails)
 *  GET /readyz   "can it do real work?"    (database and S3 storage reachable)
 */

import { sql } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { AppDeps } from "../server";

export const healthRoutes =
  (deps: AppDeps): FastifyPluginAsyncZod =>
  async (app) => {
    app.get(
      "/healthz",
      {
        config: { auth: "public" },
        schema: { tags: ["health"], response: { 200: z.object({ ok: z.literal(true) }) } },
      },
      async () => ({ ok: true as const }),
    );

    app.get(
      "/readyz",
      {
        config: { auth: "public" },
        schema: {
          tags: ["health"],
          response: {
            200: z.object({ ok: z.boolean(), database: z.boolean(), storage: z.boolean() }),
            503: z.object({ ok: z.boolean(), database: z.boolean(), storage: z.boolean() }),
          },
        },
      },
      async (_request, reply) => {
        const database = await deps.db
          .execute(sql`SELECT 1`)
          .then(() => true)
          .catch(() => false);
        const storage = await deps.storage.ping();
        const ok = database && storage;
        return reply.code(ok ? 200 : 503).send({ ok, database, storage });
      },
    );
  };
