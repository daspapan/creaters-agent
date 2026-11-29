#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# One-time setup for the MacBook Pro (M1 Pro, 16 GB) that acts as the server.
#
#   bash infra/mac/setup.sh
#
# Safe to run again: every step checks before it changes anything.
# It does NOT install Docker for you; install OrbStack first (https://orbstack.dev).
# ---------------------------------------------------------------------------
set -euo pipefail

SSD="${KIDS_SSD:-/Volumes/KidsSSD}"
DATA_DIR="$SSD/kids-agent"

say() { printf "\n\033[1m==> %s\033[0m\n" "$1"; }

# 1. External SSD --------------------------------------------------------------
say "Checking the external SSD at $SSD"
if [ ! -d "$SSD" ]; then
  echo "Plug in the external SSD and name it 'KidsSSD' (or set KIDS_SSD=/Volumes/<name>)."
  echo "The internal disk has only ~32 GB free: not enough for models, images and video."
  exit 1
fi
mkdir -p "$DATA_DIR"/{postgres,redis,storage,ntfy,prometheus,loki,tempo,grafana,ollama-models,backups}
echo "Data folders ready under $DATA_DIR"

# 2. Tools from Homebrew -------------------------------------------------------------
say "Installing command-line tools with Homebrew"
if ! command -v brew >/dev/null; then
  echo "Install Homebrew first: https://brew.sh"
  exit 1
fi
for tool in node@22 pnpm git ffmpeg cloudflared; do
  brew list "$tool" >/dev/null 2>&1 || brew install "$tool"
done

if ! command -v docker >/dev/null; then
  echo "Docker is missing. Install OrbStack (recommended on a 16 GB Mac) and set its memory limit to 5 GB."
  exit 1
fi

# 3. Ollama (native, so it can use the Apple GPU) ------------------------------------
say "Setting up Ollama"
if ! command -v ollama >/dev/null; then
  brew install --cask ollama
fi
# Keep models on the SSD and load only one at a time (16 GB of memory is tight).
launchctl setenv OLLAMA_MODELS "$DATA_DIR/ollama-models"
launchctl setenv OLLAMA_MAX_LOADED_MODELS 1
launchctl setenv OLLAMA_KEEP_ALIVE 5m
echo "Restart the Ollama app now so it picks up the settings above, then press Enter."
read -r _
for model in qwen3:8b bge-m3 llama-guard3:1b qwen2.5vl:3b; do
  ollama pull "$model"
done

# 4. Whisper for subtitles (Phase 3) ------------------------------------------------
say "Installing mlx-whisper (runs on the Apple GPU)"
python3 -m pip install --user --upgrade mlx-whisper

# 5. Keep the Mac awake on power --------------------------------------------------------
say "Stopping the Mac from sleeping while on power (needs your password)"
sudo pmset -c sleep 0 disksleep 0 displaysleep 30
echo "Also turn on: System Settings > Displays > Advanced > 'Prevent automatic sleeping when the display is off'."

# 6. Project .env ----------------------------------------------------------------------
say "Preparing .env"
cd "$(dirname "$0")/../.."
if [ ! -f .env ]; then
  cp .env.example .env
  # Fill the secrets with random values so nothing ships with "change-me".
  sed -i '' "s/^COMFY_GATEWAY_TOKEN=.*/COMFY_GATEWAY_TOKEN=$(openssl rand -hex 24)/" .env
  sed -i '' "s/^S3_SECRET_KEY=.*/S3_SECRET_KEY=$(openssl rand -hex 24)/" .env
  sed -i '' "s/^GRAFANA_ADMIN_PASSWORD=.*/GRAFANA_ADMIN_PASSWORD=$(openssl rand -hex 12)/" .env
  sed -i '' "s#^DATA_DIR=.*#DATA_DIR=$DATA_DIR#" .env
  echo "Created .env with random secrets. Copy COMFY_GATEWAY_TOKEN to the Vivobook's gateway .env."
else
  echo ".env already exists, left unchanged."
fi

pnpm install

say "Done. Next: make up, then make migrate seed, then create users (see docs/setup-mac.md)."
