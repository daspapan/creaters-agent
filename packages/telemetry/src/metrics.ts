/**
 * Metric names and small helpers to create instruments.
 *
 * All names live in one object so dashboards (infra/grafana) and code agree.
 * The OTel Collector turns dots into underscores for Prometheus, e.g.
 * "agent.job.duration" becomes "agent_job_duration_seconds".
 */

import { metrics, type Counter, type Histogram, type UpDownCounter } from "@opentelemetry/api";

export const METRICS = {
  // Background jobs
  // Note: we say "job_name", not "job", because Prometheus reserves the "job" label.
  jobDuration: "agent.job.duration", // histogram, seconds, labels: queue, job_name
  jobFailures: "agent.job.failures", // counter, labels: queue, reason

  // LLM calls (Phase 1+)
  llmTokens: "llm.tokens", // counter, labels: model, prompt_version, direction
  llmLatency: "llm.latency", // histogram, seconds, labels: model
  llmJsonParseFailures: "llm.json_parse_failures", // counter

  // Content workflow
  statusTransitions: "content.status_transitions", // counter, labels: from, to, actor
  approvals: "content.approvals", // counter, labels: format

  // Render node (Windows) as seen from the Mac
  renderRequests: "render.requests", // counter, labels: workflow, result
  renderDuration: "render.duration", // histogram, seconds, labels: workflow
  renderGatewayUp: "render.gateway_up", // up-down counter (0 or 1)

  // Publishing (Phase 4)
  publishAttempts: "publish.attempts", // counter, labels: platform, result
  platformApiErrors: "platform.api_errors", // counter, labels: platform, code
} as const;

/** One meter per service. The name shows up as `otel_scope_name` in Prometheus. */
function meter() {
  return metrics.getMeter("kids-agent");
}

export function counter(name: string, description: string): Counter {
  return meter().createCounter(name, { description });
}

export function histogramSeconds(name: string, description: string): Histogram {
  return meter().createHistogram(name, { description, unit: "s" });
}

export function upDownCounter(name: string, description: string): UpDownCounter {
  return meter().createUpDownCounter(name, { description });
}
