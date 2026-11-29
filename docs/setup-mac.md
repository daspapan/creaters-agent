# Setting up the MacBook Pro (server)

The Mac runs everything except ComfyUI. It must stay on, plugged in and awake,
because the Sunday 20:00 IST brief, scheduled posts and the dashboard all live here.

## What you need

| Item | Why |
| --- | --- |
| External SSD, 1 TB, APFS, named `KidsSSD` | The internal disk has about 32 GB free: not enough for models, images and video |
| [OrbStack](https://orbstack.dev) (or Docker Desktop) | Runs the stack. Set its memory limit to **5 GB** |
| [Homebrew](https://brew.sh) | Installs Node 22, pnpm, ffmpeg, cloudflared |
| Router access | Reserve a fixed IP for the Mac (e.g. 192.168.1.20) |
| A phone with the **ntfy** app | Push alerts (brief ready, render node down...) |

Tip: `df -h /` on macOS shows the sealed system volume. To see the real free
space, run `df -h /System/Volumes/Data`.

## Steps

1. **Clone and run the setup script**
   ```bash
   cd ~/workspace/pratibhakanoo.com/creaters-agent
   bash infra/mac/setup.sh
   ```
   It creates the data folders on the SSD, installs tools, installs Ollama natively
   (so it can use the Apple GPU), pulls the models, installs mlx-whisper, stops the
   Mac from sleeping on power, and writes `.env` with random secrets.

2. **Start the stack**
   ```bash
   make up      # core + observability in Docker; migrations run automatically
   make ps      # everything should be "running" or "healthy"
   ```

3. **Load the tracker data and create users**
   ```bash
   make seed
   make user EMAIL=ananya@example.com NAME="Ananya" ROLE=creator
   make user EMAIL=ops@example.com NAME="Operator" ROLE=operator
   ```
   Each `make user` prints an `otpauth://` link. Turn it into a QR code (any QR
   generator, or open the link on the phone) and add it to the authenticator app.

4. **Check storage works with presigned URLs**
   ```bash
   make smoke
   ```

5. **Open the dashboard and Grafana**
   - Dashboard: http://macbook.local:3000 (sign in with email, password, 6-digit code)
   - Grafana: http://macbook.local:3001 (user `admin`, password `GRAFANA_ADMIN_PASSWORD` from `.env`)
   - API docs: http://macbook.local:4000/docs

6. **Subscribe to alerts**: in the ntfy app, add server `http://macbook.local:8090`
   and topic `kids-agent-alerts` (or your `NTFY_TOPIC`).

7. **Nightly backup** at 02:00 with cron (`crontab -e`):
   ```
   0 2 * * * cd ~/workspace/pratibhakanoo.com/creaters-agent && bash infra/mac/backup.sh >> /tmp/kids-backup.log 2>&1
   ```
   Do a restore drill once (Phase 0 exit gate): `make restore FROM=<backup folder>`.

## Ports the Mac exposes on the LAN

| Port | Service | Who uses it |
| --- | --- | --- |
| 3000 | Dashboard | Ananya's browser |
| 3001 | Grafana | Operator |
| 4000 | API | Dashboard, and the Vivobook's `/internal/*` callbacks |
| 8333 | Object storage (S3 API) | The Vivobook uploads renders with presigned URLs |
| 4318 | OTel Collector | The Vivobook's gateway sends traces |
| 9090 | Prometheus | Alloy on the Vivobook pushes metrics |
| 3100 | Loki | Alloy on the Vivobook pushes logs |
| 8090 | ntfy | Phones |

Postgres (5432) and Redis (6379) are bound to `127.0.0.1` only.

## Memory budget (approximate)

| Consumer | Memory |
| --- | --- |
| macOS, browser | ~4 GB |
| Ollama with one model (qwen3:8b) | ~5.5 GB |
| Docker stack (capped) | 5 GB |
| mlx-whisper while transcribing | ~1.6 GB |

Ollama is set to keep one model loaded at a time (`OLLAMA_MAX_LOADED_MODELS=1`).
If the Mac feels slow, close browser tabs before a production run.
