/**
 * Turn errors into consistent JSON responses: { code, message }.
 *
 * Domain errors from @kids/core carry a `code`; this is the only place that
 * maps those codes to HTTP status codes.
 */

import type { FastifyError, FastifyInstance } from "fastify";
import { DomainError } from "@kids/core";

const STATUS_BY_CODE: Record<string, number> = {
  INVALID_TRANSITION: 409,
  FORBIDDEN_TRANSITION: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
};

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    // 1. Our own business errors.
    if (error instanceof DomainError) {
      const status = STATUS_BY_CODE[error.code] ?? 400;
      return reply.code(status).send({ code: error.code, message: error.message });
    }

    // 2. Request validation failed (bad JSON body, wrong types...).
    if (error.validation) {
      return reply.code(400).send({ code: "BAD_REQUEST", message: error.message });
    }

    // 3. Errors Fastify already gave a status (e.g. 429 from the rate limiter).
    if (error.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ code: error.code ?? "ERROR", message: error.message });
    }

    // 4. Anything else is a bug. Log the details, but do not leak them to the client.
    request.log.error({ err: error }, "unhandled error");
    return reply.code(500).send({ code: "INTERNAL", message: "Something went wrong. It has been logged." });
  });
}
