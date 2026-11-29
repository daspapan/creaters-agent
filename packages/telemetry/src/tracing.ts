/**
 * Small helpers around the OpenTelemetry tracing API.
 */

import { SpanStatusCode, context, propagation, trace, type Attributes } from "@opentelemetry/api";

const tracer = () => trace.getTracer("kids-agent");

/**
 * Run `work` inside a new span named `name`.
 *
 * - The span ends automatically, even if `work` throws.
 * - Errors are recorded on the span and then re-thrown, so callers still see them.
 *
 * Example:
 *   const story = await withSpan("story.transition", { story_id: id }, () => repo.transition(...));
 */
export async function withSpan<T>(name: string, attributes: Attributes, work: () => Promise<T>): Promise<T> {
  return tracer().startActiveSpan(name, { attributes }, async (span) => {
    try {
      const result = await work();
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (error) {
      span.recordException(error as Error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: (error as Error).message });
      throw error;
    } finally {
      span.end();
    }
  });
}

/**
 * The current trace as a W3C `traceparent` string, or undefined if there is none.
 * We send it to the Windows gateway so its spans join the same trace (test X-T09).
 */
export function currentTraceparent(): string | undefined {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier.traceparent;
}

/**
 * Run `work` as a child of a trace started on another machine.
 * Used by the gateway when it receives a `traceparent` from the Mac.
 */
export async function withRemoteParent<T>(
  traceparent: string | undefined,
  work: () => Promise<T>,
): Promise<T> {
  if (!traceparent) {
    return work();
  }
  const parentContext = propagation.extract(context.active(), { traceparent });
  return context.with(parentContext, work);
}
