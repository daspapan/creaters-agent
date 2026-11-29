# Architecture

## The rule everything is built around

**The agent drafts, schedules and prepares. Only Ananya approves.** That rule is
enforced in code, not by convention:

1. `packages/core/src/status.ts` is the only place that defines which status
   changes exist and who may make them. Only the `creator` role can move a story to
   `APPROVED`.
2. `packages/db/src/repositories/stories.ts` is the only place that changes a
   status. It locks the row, checks the state machine, checks the version, writes
   the audit log and the outbox event, all in one transaction.
3. The audit log is append-only at the database level (a trigger rejects UPDATE,
   DELETE and TRUNCATE).
4. From Phase 4, the publisher re-checks the approval audit row and the content
   hash before every platform call.

## Two machines

```
 MacBook Pro (server)                                   ASUS Vivobook (render node)
 ------------------------------------------------       ------------------------------
 Next.js dashboard  --/api-->  Fastify API              Render gateway :7860
                                   |                        |  (token, IP, contract version,
                     Postgres  <---+---> outbox             |   workflow hash, model check)
                                   |        |               v
                              BullMQ workers <---LAN--->  ComfyUI Desktop (127.0.0.1:8000)
                                   |                        |
                  SeaweedFS (S3) <--- presigned PUT --------+
                                   |
         Ollama, mlx-whisper, ffmpeg (native macOS, Apple GPU)
         OTel Collector, Prometheus, Loki, Tempo, Grafana, Phoenix, ntfy
```

### A render, step by step

1. The production worker calls `createRenderJob()` (`apps/workers/src/render/dispatch.ts`):
   it saves a `render_job` row, signs one upload URL per image, and queues a
   `dispatch` job whose id is the render id (so queueing twice does nothing).
2. The dispatch job sends `POST /render` to the gateway with the workflow's sha256,
   the parameters, the upload URLs, the callback URL and the current trace id.
   If the Vivobook is unreachable, BullMQ retries every 30 s for 30 minutes and an
   alert goes to the phone after 10 minutes.
3. The gateway checks the token, the caller's IP, the contract version, the
   workflow hash and the model files, then saves the job to disk and queues it.
4. The runner fills the workflow template, queues it in ComfyUI, and polls
   `/history` until it finishes. On out-of-memory it frees VRAM and retries one
   image at a time.
5. Each image is uploaded straight into storage on the Mac with its presigned URL.
   If a URL has expired, the gateway asks the Mac for a fresh one.
6. The gateway calls `POST /internal/render-complete` on the Mac with the image
   hashes. The Mac also polls, in case the callback is lost.

### Why a gateway instead of exposing ComfyUI?

ComfyUI has no authentication, and the Comfy team says the Desktop app is not
meant to be run as a server. The gateway adds authentication, validation,
idempotency, persistence across restarts, metrics and a stable contract, and it
keeps ComfyUI on localhost.

## Data flow for a status change

```
API request -> transitionStory() -> [ story row + audit row + outbox row ] commit
                                                               |
                         outbox relay (every 1 s) --> BullMQ job "outbox-<id>"
                                                               |
                                    story-events worker routes by new status
```

The outbox makes this exactly-once: if anything crashes between the commit and
the queue, the relay delivers it on the next pass, and BullMQ ignores a second
job with the same id.

## Observability

| Signal | From | To |
| --- | --- | --- |
| Traces | OTel SDK in api, workers, gateway | OTel Collector -> Tempo |
| Metrics (Mac) | OTel SDK | OTel Collector -> Prometheus |
| Metrics (Vivobook) | gateway `/metrics`, Windows, GPU exporter | Alloy -> Prometheus remote write |
| Logs (Mac) | pino JSON to stdout | Alloy (Docker) -> Loki |
| Logs (Vivobook) | gateway log file | Alloy -> Loki |
| LLM calls (Phase 1+) | OpenInference instrumentation | Phoenix |
| Business events | `audit_event` table | Dashboard Activity page |

Every log line carries `trace_id`; Grafana links logs to traces and back. The
Mac sends a W3C `traceparent` with each render, so one trace covers both laptops.
