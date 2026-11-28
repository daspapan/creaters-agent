/**
 * Prometheus metrics for the gateway, served at GET /metrics.
 *
 * Grafana Alloy on the Windows laptop scrapes this endpoint and forwards the
 * numbers to Prometheus on the Mac (see infra/windows/alloy.config).
 */

import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from "prom-client";

export const registry = new Registry();
collectDefaultMetrics({ register: registry, prefix: "comfy_gateway_" });

export const renderRequests = new Counter({
  name: "render_requests_total",
  help: "Renders finished, by workflow and result",
  labelNames: ["workflow", "result"] as const,
  registers: [registry],
});

export const renderDuration = new Histogram({
  name: "render_duration_seconds",
  help: "Time from start to all images uploaded",
  labelNames: ["workflow"] as const,
  buckets: [5, 10, 20, 30, 60, 120, 300, 600],
  registers: [registry],
});

export const renderOom = new Counter({
  name: "render_oom_total",
  help: "Out-of-memory errors from ComfyUI (each triggers one low-VRAM retry)",
  registers: [registry],
});

export const renderQueueDepth = new Gauge({
  name: "render_queue_depth",
  help: "Renders waiting or running",
  registers: [registry],
});

export const comfyUp = new Gauge({
  name: "comfy_up",
  help: "1 when ComfyUI answers /system_stats",
  registers: [registry],
});

export const vramFreeBytes = new Gauge({
  name: "comfy_vram_free_bytes",
  help: "Free GPU memory reported by ComfyUI",
  registers: [registry],
});
