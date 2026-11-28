/**
 * Structured JSON logger (pino).
 *
 * Every log line automatically gets `trace_id` and `span_id` from the active
 * OpenTelemetry span. In Grafana you can click from a log line in Loki straight
 * to its trace in Tempo, and back (test P0-T09).
 *
 * Add business ids as fields, not inside the message text:
 *   log.info({ story_id: "ST-004", post_id: "PUB-004" }, "post approved")
 */

import { trace } from "@opentelemetry/api";
import pino, { type Logger } from "pino";

export type { Logger } from "pino";

/** Field names we always use for the same thing, so Loki queries stay simple. */
export const LOG_FIELDS = {
  storyId: "story_id",
  postId: "post_id",
  renderId: "render_id",
  jobId: "job_id",
  queue: "queue",
  actor: "actor",
} as const;

export function createLogger(service: string): Logger {
  return pino({
    level: process.env.LOG_LEVEL ?? "info",
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    // Never print secrets, even by accident.
    redact: {
      paths: [
        "*.password",
        "*.token",
        "*.accessToken",
        "*.secret",
        "req.headers.authorization",
        "req.headers.cookie",
      ],
      censor: "[redacted]",
    },
    // mixin() runs for every log line. We use it to attach the current trace.
    mixin() {
      const span = trace.getActiveSpan();
      if (!span) {
        return {};
      }
      const context = span.spanContext();
      return { trace_id: context.traceId, span_id: context.spanId };
    },
  });
}
