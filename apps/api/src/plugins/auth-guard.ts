/**
 * Who may call which route.
 *
 * Every route declares an access level in its `config.auth`:
 *
 *   public    anyone (health checks, login)
 *   user      any signed-in user (creator or operator)
 *   creator   only Ananya
 *   operator  only the operator
 *   internal  only the render gateway, with the shared bearer token
 *
 * A route WITHOUT `config.auth` is treated as "user". Secure by default: if a
 * developer forgets the setting, the route still needs a login (test P0-T06).
 */

import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import { CONTRACT_VERSION, CONTRACT_VERSION_HEADER } from "@kids/contracts";
import type { Clock } from "@kids/core";
import type { Database } from "@kids/db";
import { SESSION_COOKIE, findSessionUser, type SessionUser } from "../auth/sessions";

export type AuthLevel = "public" | "user" | "creator" | "operator" | "internal";

// Teach TypeScript about our additions to Fastify's types.
declare module "fastify" {
  interface FastifyContextConfig {
    auth?: AuthLevel;
  }
  interface FastifyRequest {
    user: SessionUser | null;
  }
  interface FastifyInstance {
    /** Every route with its access level. Used by tests (P0-T06) and handy when debugging. */
    registeredRoutes: Array<{ method: string; url: string; auth: AuthLevel }>;
  }
}

interface AuthGuardOptions {
  db: Database;
  clock: Clock;
  internalToken: string;
}

/** Compare secrets in constant time (see password.ts for why). */
function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function bearerToken(request: FastifyRequest): string | undefined {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return undefined;
  }
  return header.slice("Bearer ".length).trim();
}

async function authGuard(app: FastifyInstance, options: AuthGuardOptions): Promise<void> {
  app.decorateRequest("user", null);

  app.decorate("registeredRoutes", []);

  app.addHook("onRoute", (route) => {
    // Swagger UI and its JSON live under /docs; mark them public when they register.
    if (route.url.startsWith("/docs")) {
      route.config = { ...(route.config ?? {}), auth: "public" };
    }
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) {
      app.registeredRoutes.push({ method, url: route.url, auth: route.config?.auth ?? "user" });
    }
  });

  app.addHook("onRequest", async (request: FastifyRequest, reply: FastifyReply) => {
    const level: AuthLevel = request.routeOptions.config?.auth ?? "user";

    if (level === "public") {
      return;
    }

    // --- Machine-to-machine calls from the Windows render gateway ---
    if (level === "internal") {
      const token = bearerToken(request);
      if (!token || !safeEqual(token, options.internalToken)) {
        return reply.code(401).send({ code: "UNAUTHORIZED", message: "Missing or wrong gateway token." });
      }
      const version = request.headers[CONTRACT_VERSION_HEADER];
      if (version !== CONTRACT_VERSION) {
        return reply.code(409).send({
          code: "CONTRACT_VERSION_MISMATCH",
          message: `Gateway speaks contract ${String(version)}, API speaks ${CONTRACT_VERSION}. Deploy the same commit on both laptops.`,
        });
      }
      return;
    }

    // --- People using the dashboard ---
    const token = request.cookies[SESSION_COOKIE] ?? bearerToken(request);
    const user = token ? await findSessionUser(options.db, token, options.clock) : null;
    if (!user) {
      return reply.code(401).send({ code: "UNAUTHORIZED", message: "Please sign in." });
    }
    request.user = user;

    if (level === "creator" && user.role !== "creator") {
      return reply.code(403).send({ code: "FORBIDDEN", message: "Only the creator can do this." });
    }
    if (level === "operator" && user.role !== "operator") {
      return reply.code(403).send({ code: "FORBIDDEN", message: "Only the operator can do this." });
    }
  });
}

// fastify-plugin makes the hooks apply to the whole app, not just this plugin's scope.
export default fp(authGuard, { name: "auth-guard" });
