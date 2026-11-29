/**
 * Build the Fastify app.
 *
 * `buildServer()` takes every dependency as an argument (database, storage,
 * clock, config) and does not start listening. Tests call it with a test
 * database and a fake clock, then use `app.inject()` to send requests without a
 * real network port.
 */

import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import type { Clock } from "@kids/core";
import type { Database } from "@kids/db";
import type { ApiConfig } from "./config";
import authGuard from "./plugins/auth-guard";
import { registerErrorHandler } from "./plugins/errors";
import { authRoutes } from "./routes/auth";
import { healthRoutes } from "./routes/health";
import { internalRoutes } from "./routes/internal";
import { researchRoutes } from "./routes/research";
import { storyRoutes } from "./routes/stories";

/** The small slice of @kids/storage the API uses. Tests pass a fake. */
export interface StorageLike {
  ping(): Promise<boolean>;
  presignPut(key: string, contentType: string): Promise<string>;
}

export interface AppDeps {
  db: Database;
  storage: StorageLike;
  clock: Clock;
  config: ApiConfig;
}

export async function buildServer(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: deps.config.LOG_LEVEL },
    // Trust X-Forwarded-For only from the local reverse proxy / tunnel.
    trustProxy: "127.0.0.1",
  }).withTypeProvider<ZodTypeProvider>();

  // Zod schemas validate requests and shape responses.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  registerErrorHandler(app);

  await app.register(cookie);
  await app.register(cors, { origin: deps.config.WEB_ORIGIN, credentials: true });
  // global: false -> only routes that set config.rateLimit are limited (the login route).
  await app.register(rateLimit, { global: false });

  // The auth guard must come before any route (including Swagger's), so its
  // onRoute hook sees every route as it is registered.
  await app.register(authGuard, {
    db: deps.db,
    clock: deps.clock,
    internalToken: deps.config.COMFY_GATEWAY_TOKEN,
  });

  // OpenAPI document generated from the Zod schemas. Browse it at /docs.
  await app.register(swagger, {
    openapi: { info: { title: "Kids Content Agent API", version: "0.1.0" } },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: "/docs" });

  await app.register(healthRoutes(deps));
  await app.register(authRoutes(deps));
  await app.register(storyRoutes(deps));
  await app.register(researchRoutes(deps));
  await app.register(internalRoutes(deps));

  return app;
}
