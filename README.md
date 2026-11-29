# Creators Agent: local AI agent for a kids' storytelling brand

Ananya records the story. The agent does everything else, and nothing goes out
without her approval.

This repository is the local, self-hosted build of the system described in the
"Kids Content AI Agent" articles: Ollama instead of Bedrock, ComfyUI instead of
Titan, and two laptops instead of AWS.

| Machine | Role | Runs |
| --- | --- | --- |
| **MacBook Pro M1 Pro, 16 GB** | Server | Dashboard, API, workers, Postgres, object storage, Ollama, Whisper, FFmpeg, observability |
| **ASUS Vivobook, RTX 4050 6 GB** | Render node | ComfyUI Desktop and the render gateway in front of it |

The roadmap (phases, test cases, gates) lives in the project doc
*Kids Content AI Agent: Local Ollama Build Roadmap*. This repo currently contains
**Phase 0 (foundation)**, the **render gateway** for the Windows laptop, and the
first Phase 1 feature: **on-demand trend research**.

---

## What works today

- **Content state machine** with 17 statuses. Only the creator can approve a post; every move is checked, locked, audited and announced through a transactional outbox.
- **Postgres schema** that mirrors the tracker spreadsheet, seeded with its rows (ST-001 to ST-006, PUB-001 to PUB-005, the brand pipeline).
- **API** (Fastify + Zod): sign-in with password **and** a 6-digit authenticator code, role checks on every route, append-only audit log, OpenAPI docs at `/docs`.
- **Workers** (BullMQ): outbox relay with exactly-once delivery, render dispatch to the Windows laptop that waits patiently when it is asleep, health checks and phone alerts.
- **Render gateway** (Windows): token + IP + contract-version checks, workflow hash check against the Mac, model file check, ComfyUI queueing, out-of-memory retry in low-VRAM mode, presigned uploads with URL refresh, resume after restart, Prometheus metrics.
- **Research trends button** (Phase 1): Ananya describes her niche and presses the button. A worker searches Google News, YouTube, Reddit or SearXNG (whichever are enabled) plus her own best posts, then asks the local model for a summary, trends with evidence links, 10 story ideas, hooks, hashtag sets, a format mix and topics to avoid. She approves, defers or skips each idea; approved ideas become stories in `SCRIPTING`.
- **Dashboard** (Next.js): sign-in, stories list, the research page, approve/skip buttons driven by the server's state machine, placeholders for later phases.
- **Observability**: OpenTelemetry traces across both laptops, Prometheus metrics, Loki logs with trace links, Grafana dashboards, alert rules pushed to the phone through ntfy.
- **106 automated tests**, mapped to the roadmap's test IDs in [docs/testing.md](docs/testing.md).

## Repository layout

```
apps/
  api/            TypeScript API (Mac)
  workers/        BullMQ workers (Mac)
  web/            Next.js dashboard (Mac)
  comfy-gateway/  Render gateway (Windows)
packages/
  core/           State machine, hashing, clock, repo paths
  contracts/      Zod schemas shared by Mac and Windows (the LAN contract)
  db/             Drizzle schema, migrations, seed data, repositories
  storage/        S3 presigned URLs (SeaweedFS locally)
  llm/            Ollama client with schema-checked JSON, versioned prompts
  telemetry/      OpenTelemetry, logger, metric names
infra/
  compose/        Docker Compose stack + configs for the Mac
  comfy/          ComfyUI workflows (API format) + model manifest
  mac/            setup, backup and restore scripts
  windows/        setup, deploy, model hashing scripts + Alloy config
  grafana/        data sources and dashboards
docs/             setup guides, architecture, testing map, decisions
```

## Quick start

1. **Mac:** follow [docs/setup-mac.md](docs/setup-mac.md). In short:
   ```bash
   bash infra/mac/setup.sh
   make up
   make seed
   make user EMAIL=ananya@example.com NAME="Ananya" ROLE=creator
   make smoke
   ```
   Then open http://macbook.local:3000 (dashboard) and http://macbook.local:3001 (Grafana).
2. **Vivobook:** follow [docs/setup-windows.md](docs/setup-windows.md):
   ```powershell
   .\infra\windows\setup.ps1 -MacIp 192.168.1.20
   ```
3. **Check the link** from the Mac:
   ```bash
   curl -H "authorization: Bearer $COMFY_GATEWAY_TOKEN" -H "x-contract-version: 1" http://vivobook.local:7860/healthz
   ```

## Developing

```bash
pnpm install
make up                 # Postgres, Redis, storage, observability in Docker
pnpm dev                # api, workers and web with hot reload
make test               # unit + integration tests (needs Postgres and Redis)
make test-unit          # no database needed
make lint typecheck
```

Integration tests use `TEST_DATABASE_URL` (default `postgres://kids:kids@localhost:5432/kids_test`)
and wipe that database; the helper refuses any URL without "test" in it.

## Code style

The code is written to be read by a mid-level developer: plain functions, early
returns, no clever generics, and a comment on every file explaining what it is for
and *why* it works the way it does. When in doubt, choose the boring option and
explain it.

## Important notes

- **Object storage is SeaweedFS, not MinIO.** MinIO's community edition is no longer maintained and its images were withdrawn in late 2025. SeaweedFS speaks the same S3 API.
- **Line endings are forced to LF** (`.gitattributes`). The Mac and the Vivobook compare workflow file hashes; Windows' default CRLF conversion would break every render.
- **ComfyUI stays on localhost.** Only the gateway listens on the LAN, behind Windows Firewall, a token and an IP allow-list.
- **Model hashes** in `infra/comfy/models.yaml` are placeholders until you fill them in with `infra/windows/hash-models.ps1`.
