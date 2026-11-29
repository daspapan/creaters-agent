# Tests and the roadmap's test IDs

Run everything with `make test` (needs Postgres with pgvector and Redis; `make up`
starts both). `make test-unit` needs nothing.

| Kind | File pattern | Needs |
| --- | --- | --- |
| Unit | `*.test.ts` | nothing |
| Integration | `*.int.test.ts` | Postgres (`TEST_DATABASE_URL`), Redis (`REDIS_URL`) |

## Where each roadmap test lives

Status: **auto** = automated in CI; **manual** = a check you do on the machines
(listed in the phase exit gate); **later** = belongs to a phase not built yet.

| ID | What | Status | Where |
| --- | --- | --- | --- |
| P0-T01 | `make up` on a clean Mac, all healthy | manual | `make up && make ps` |
| P0-T02 | Ollama on Metal, ComfyUI sees the RTX 4050 | manual | `ollama ps`; gateway `/healthz` |
| P0-T03 | Migrations apply cleanly, re-run is a no-op | auto | `packages/db/src/db.int.test.ts` |
| P0-T04 | Seed matches the tracker sheets | auto | `packages/db/src/db.int.test.ts` |
| P0-T05 | Every status pair x actor checked | auto | `packages/core/src/status.test.ts`, `db.int.test.ts` |
| P0-T06 | Every non-public route returns 401 | auto | `apps/api/src/api.int.test.ts` |
| P0-T07 | Operator approving gets 403 + audit row | auto | `apps/api/src/api.int.test.ts` |
| P0-T08 | No login without the 6-digit code | auto | `api.int.test.ts`, `apps/api/src/auth/totp.test.ts` |
| P0-T09 | One trace id in Tempo, Loki and Prometheus | manual | heartbeat job, Grafana Explore |
| P0-T10 | Alert reaches the phone via ntfy | manual | stop the workers for 5 min (HeartbeatMissing) |
| P0-T11 | Audit log rejects UPDATE / DELETE / TRUNCATE | auto | `packages/db/src/db.int.test.ts` |
| P0-T12 | No secrets in repo or images | auto | CI `gitleaks` job |
| P0-T13 | Backup then restore, hashes match | manual | `make backup`, `make restore` |
| P0-T14 | Tunnel exposes only /media and /oauth | later | Phase 4 |
| P1-T03 | Trend sources parse recorded responses | auto | `apps/workers/src/research/sources.test.ts` |
| P1-T04 | A failing source does not stop the research | auto | `sources.test.ts`, `run-research.int.test.ts` |
| P1-T05 | All sources fail: result from own posts, marked degraded | auto | `sources.test.ts`, `run-research.int.test.ts` |
| P1-T06 | Invalid model JSON: one retry, then a clear failure | auto | `packages/llm/src/ollama.test.ts`, `run-research.int.test.ts` |
| P1-T08 | Ideas repeating existing stories are dropped | auto | `run-research.int.test.ts` |
| P1-T12 | Approve / defer / skip ideas from the dashboard | auto | `apps/api/src/api.int.test.ts` (research block) |
| P1-T15 | Prompt injection in web text stays in the data block | auto | `packages/llm/src/ollama.test.ts` |
| P2-T01 | Outbox delivers exactly once after a crash | auto | `apps/workers/src/outbox-relay.int.test.ts` |
| P2-T12 | Two tabs: the stale one gets 409 | auto | `db.int.test.ts`, `api.int.test.ts` |
| P4-T18 | One engagement formula | auto | `packages/core/src/hash.test.ts`, `db.int.test.ts` |
| X-T01 | Gateway: bad token / wrong IP refused | auto | `apps/comfy-gateway/src/gateway.test.ts`, `api.int.test.ts` |
| X-T02 | ComfyUI port not reachable from the Mac | manual | `curl http://vivobook.local:8000` must fail |
| X-T03 | Workflow hash or contract mismatch refused | auto | `gateway.test.ts`, `api.int.test.ts` |
| X-T04 | Model file differs from manifest: renders held | auto | `gateway.test.ts` |
| X-T05 | Vivobook asleep: job waits, one alert after 10 min | auto | `apps/workers/src/render/dispatch.test.ts` |
| X-T06 | Gateway restart resumes without re-rendering | auto | `gateway.test.ts` |
| X-T07 | Out of VRAM: free memory, retry one image at a time | auto | `gateway.test.ts` |
| X-T08 | Expired upload URL refreshed from the Mac | auto | `gateway.test.ts`, `api.int.test.ts` |
| X-T09 | One trace across both laptops | manual | render once, open the trace in Tempo |
| X-T10 | Clock skew alert | later | needs a skew metric from Alloy |
| X-T11 | Mac memory under load | manual | Phase 3 run with Activity Monitor |
| X-T12 | Sunday brief with lid closed | later | Phase 1 |

Other behaviour covered: idempotent render submit, missing workflow placeholders,
ComfyUI down on `/healthz`, login rate limit (429), expired sessions, OpenAPI
document, readiness when storage is down, unknown outbox topics kept, concurrent
transitions on the same story.

## Writing a new test

- Name the roadmap ID in the `describe` or `it` text, e.g. `"... (P1-T08)"`.
- Use `FakeClock` from `@kids/core` for anything time-based.
- Use `freshTestDb()` from `packages/db/src/testing.ts` for a clean database.
- Platform and ComfyUI calls are always faked in CI; real accounts only in the
  nightly live smoke (Phase 4).
