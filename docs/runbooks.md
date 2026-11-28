# Runbooks

What to do when an alert fires. Each section matches an alert in
`infra/compose/config/prometheus/alerts.yml` or a push notification.

## "Vivobook render node is down" / RenderGatewayDown

Renders wait; scripts and publishing are unaffected.

1. Is the laptop on, awake, plugged in and on Wi-Fi?
2. On the Vivobook: `Get-Service KidsComfyGateway` should be *Running*. If not: `nssm start KidsComfyGateway`.
3. Is ComfyUI Desktop open? The gateway answers, but `/healthz` shows `"comfy": {"up": false}` when it is closed.
4. From the Mac: `curl -H "authorization: Bearer $COMFY_GATEWAY_TOKEN" -H "x-contract-version: 1" http://vivobook.local:7860/healthz`
5. Queued renders resume by themselves within 30 s of the gateway coming back.

## "Render rejected: WORKFLOW_HASH_MISMATCH"

The laptops are on different commits. On the Vivobook: `.\infra\windows\deploy.ps1`.
If it persists, check `git config core.autocrlf` is `false` on the Vivobook.

## MODEL_MISMATCH on /render

A model file is missing or changed. `/healthz` lists which. Re-download the file,
or if the change is intended, run `hash-models.ps1` and update `models.yaml`.

## RenderOutOfMemoryRepeated

The RTX 4050 ran out of VRAM more than 3 times in an hour. Close other GPU apps
(games, browsers with video), lower `width`/`height` or `steps` in the render
params, or restart ComfyUI Desktop to clear fragmented memory.

## HeartbeatMissing

The workers are not running jobs. `make ps`, then `make logs`. Usually Redis is
down or the workers crashed on start-up (check `.env`).

## JobFailureRateHigh

Open the Operator dashboard in Grafana, find the queue, click a failing job's log
line, and follow its `trace_id` into Tempo to see which step failed.

## Restoring from backup

```bash
ls /Volumes/KidsSSD/kids-agent/backups/
make restore FROM=/Volumes/KidsSSD/kids-agent/backups/<folder>
```
The script stops the API and workers, restores Postgres and files, verifies file
checksums and starts everything again.
