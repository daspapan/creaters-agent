/**
 * Sign-in and sign-out.
 *
 * Login needs ALL THREE: email, password and the current 6-digit code from the
 * authenticator app. There is no "password only" path (test P0-T08).
 */

import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { recordAudit, users } from "@kids/db";
import { verifyPassword } from "../auth/password";
import { SESSION_COOKIE, createSession, deleteSession } from "../auth/sessions";
import { verifyTotp } from "../auth/totp";
import type { AppDeps } from "../server";

const UserView = z.object({
  id: z.string(),
  email: z.string(),
  displayName: z.string(),
  role: z.enum(["creator", "operator"]),
});

const ErrorView = z.object({ code: z.string(), message: z.string() });

export const authRoutes =
  (deps: AppDeps): FastifyPluginAsyncZod =>
  async (app) => {
    app.post(
      "/auth/login",
      {
        config: {
          auth: "public",
          // At most 5 attempts per minute per IP address: slows down password guessing.
          rateLimit: { max: 5, timeWindow: "1 minute" },
        },
        schema: {
          tags: ["auth"],
          body: z.object({
            email: z.email(),
            password: z.string().min(1),
            totp: z.string().regex(/^\d{6}$/, "6-digit code from your authenticator app"),
          }),
          response: { 200: UserView, 401: ErrorView },
        },
      },
      async (request, reply) => {
        const { email, password, totp } = request.body;

        const rows = await deps.db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
        const user = rows[0];

        // Check everything before answering, and give the same message whatever was wrong,
        // so the response does not reveal whether the email exists.
        const passwordOk = user ? await verifyPassword(password, user.passwordHash) : false;
        const totpOk = user ? verifyTotp(user.totpSecret, totp, deps.clock.now()) : false;

        if (!user || !passwordOk || !totpOk) {
          // Record which check failed (for the operator), but never tell the caller.
          let reason = "totp";
          if (!user) {
            reason = "unknown_email";
          } else if (!passwordOk) {
            reason = "password";
          }
          await recordAudit(deps.db, {
            actorType: "system",
            actorId: "api",
            action: "auth.login_failed",
            entityType: "user",
            entityId: email.toLowerCase(),
            after: { ip: request.ip, reason },
          });
          return reply.code(401).send({ code: "UNAUTHORIZED", message: "Email, password or code is wrong." });
        }

        const token = await createSession(deps.db, user.id, deps.config.SESSION_TTL_HOURS, deps.clock);
        reply.setCookie(SESSION_COOKIE, token, {
          path: "/",
          httpOnly: true, // JavaScript in the page cannot read it
          sameSite: "lax",
          secure: deps.config.COOKIE_SECURE,
          maxAge: deps.config.SESSION_TTL_HOURS * 3600,
        });

        await recordAudit(deps.db, {
          actorType: user.role,
          actorId: user.id,
          action: "auth.login",
          entityType: "user",
          entityId: user.id,
          after: { ip: request.ip },
        });

        return { id: user.id, email: user.email, displayName: user.displayName, role: user.role };
      },
    );

    app.post(
      "/auth/logout",
      { schema: { tags: ["auth"], response: { 204: z.null() } } },
      async (request, reply) => {
        const token = request.cookies[SESSION_COOKIE];
        if (token) {
          await deleteSession(deps.db, token);
        }
        reply.clearCookie(SESSION_COOKIE, { path: "/" });
        return reply.code(204).send(null);
      },
    );

    app.get("/auth/me", { schema: { tags: ["auth"], response: { 200: UserView } } }, async (request) => {
      // The auth guard already guaranteed request.user is set on this route.
      return request.user!;
    });
  };
