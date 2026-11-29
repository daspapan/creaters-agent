# Decisions

Short records of choices that are not obvious from the code. Newest first.

## D-008 SeaweedFS instead of MinIO (2026-11)

MinIO's community edition stopped shipping Docker images in October 2025 and was
later marked unmaintained and archived. We use SeaweedFS with its S3 API. The code
only depends on the S3 API (`@aws-sdk/client-s3`), so switching again (Garage,
RustFS) is a Compose change. Newer AWS SDKs add checksum headers by default; we
set `requestChecksumCalculation: "WHEN_REQUIRED"` for compatibility.

## D-007 Own session auth with TOTP, not Keycloak or an auth library (2026-11)

Keycloak's JVM costs ~700 MB on a 16 GB Mac. An auth library would hide the parts
we most need to understand. Instead: scrypt passwords, RFC 6238 TOTP (tested
against the RFC vectors), random session tokens stored as sha256. About 200 lines,
all in `apps/api/src/auth`.

## D-006 Render gateway in front of ComfyUI Desktop (2026-11)

ComfyUI has no auth and the Desktop app is not built to be a server. The gateway
adds auth, validation, idempotency, restart safety, metrics and a typed contract,
and lets ComfyUI stay on localhost.

## D-005 Poll ComfyUI's /history instead of its websocket (2026-11)

Polling once a second adds at most a second per render and is far simpler to
read, test and recover after a restart.

## D-004 One monorepo for both laptops (2026-11)

The Mac and the Vivobook share `packages/contracts` and the workflow files. In one
repo, a contract change updates both sides in the same commit and the compiler
catches mismatches. Each laptop deploys only its part.

## D-003 Transactional outbox + BullMQ (2026-11)

Replaces Step Functions / DynamoDB Streams. The outbox makes status-change events
exactly-once without a distributed transaction; BullMQ gives retries, backoff and
schedules on the Redis we already run.

## D-002 Drizzle ORM and plain SQL migrations (2026-11)

The schema reads like the tables it creates, migrations are reviewable SQL files,
and custom SQL (pgvector, the audit trigger) sits alongside generated SQL.

## D-001 Ollama native on macOS, everything else in Docker (2026-11)

Docker on a Mac cannot use the Apple GPU, so Ollama and mlx-whisper run natively;
containers reach Ollama at `host.docker.internal:11434`.
