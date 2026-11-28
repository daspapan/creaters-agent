/**
 * OpenTelemetry bootstrap.
 *
 * Call `startTelemetry("api")` as the very first thing in a service's entry file,
 * before importing Fastify, pg or ioredis, so auto-instrumentation can patch them.
 *
 * Where the data goes:
 *   service --OTLP/HTTP--> OTel Collector (Docker on the Mac)
 *     traces  -> Tempo
 *     metrics -> Prometheus
 *   Logs are written as JSON to stdout by pino (see logger.ts) and collected by Docker/Loki.
 */

import { NodeSDK } from "@opentelemetry/sdk-node";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";

let sdk: NodeSDK | undefined;

/**
 * Start tracing and metrics for one service.
 *
 * Returns an async `shutdown` function. Call it on SIGTERM so the last spans
 * and metrics are flushed before the process exits.
 *
 * Telemetry is skipped (a no-op) when:
 *  - OTEL_SDK_DISABLED=true, or
 *  - running under Vitest (tests should not need a collector).
 */
export function startTelemetry(serviceName: string): () => Promise<void> {
  const disabled = process.env.OTEL_SDK_DISABLED === "true" || process.env.VITEST !== undefined;
  if (disabled || sdk) {
    return async () => {};
  }

  // Default to the collector running in Docker on the same Mac.
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? "http://localhost:4318";

  sdk = new NodeSDK({
    serviceName,
    traceExporter: new OTLPTraceExporter({ url: `${endpoint}/v1/traces` }),
    metricReaders: [
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter({ url: `${endpoint}/v1/metrics` }),
        exportIntervalMillis: 15_000, // matches the Prometheus scrape interval
      }),
    ],
    instrumentations: [
      getNodeAutoInstrumentations({
        // File-system spans are very noisy and tell us little. Turn them off.
        "@opentelemetry/instrumentation-fs": { enabled: false },
      }),
    ],
  });

  sdk.start();

  return async () => {
    try {
      await sdk?.shutdown();
    } finally {
      sdk = undefined;
    }
  };
}
