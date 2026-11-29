# Everyday commands on the MacBook. Run `make help` to list them.
COMPOSE = docker compose --env-file .env -f infra/compose/docker-compose.yml

.PHONY: help up down restart logs ps migrate seed user smoke test test-unit test-integration lint typecheck backup restore up-tunnel

help: ## Show this list
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  make %-18s %s\n", $$1, $$2}'

up: ## Start the core + observability stack in Docker
	$(COMPOSE) --profile core --profile observability up -d --build

up-tunnel: ## Also start the Cloudflare Tunnel (Phase 4)
	$(COMPOSE) --profile core --profile observability --profile tunnel up -d

down: ## Stop everything (data stays on the SSD)
	$(COMPOSE) --profile core --profile observability --profile tunnel down

restart: ## Rebuild and restart the Node services after a code change
	$(COMPOSE) --profile core up -d --build api workers web

logs: ## Follow logs of the Node services
	$(COMPOSE) --profile core logs -f api workers web

ps: ## Show container status
	$(COMPOSE) --profile core --profile observability ps

migrate: ## Apply database migrations (also runs automatically on `make up`)
	pnpm db:migrate

seed: ## Load the tracker spreadsheet rows into the database
	pnpm db:seed

user: ## Create a dashboard user: make user EMAIL=a@b.com NAME="Ananya" ROLE=creator
	pnpm --filter @kids/api create-user --email "$(EMAIL)" --name "$(NAME)" --role "$(ROLE)"

smoke: ## Check presigned uploads/downloads against the storage service
	pnpm --filter @kids/storage smoke

test: ## All tests (needs Postgres + Redis running: `make up` first)
	pnpm test

test-unit: ## Unit tests only (no database needed)
	pnpm test:unit

test-integration: ## Integration tests (uses TEST_DATABASE_URL, default kids_test)
	pnpm test:integration

lint: ## ESLint
	pnpm lint

typecheck: ## TypeScript in every package
	pnpm typecheck

backup: ## Back up Postgres + stored files to the SSD backups folder
	bash infra/mac/backup.sh

restore: ## Restore from a backup folder: make restore FROM=/Volumes/KidsSSD/kids-agent/backups/2026-12-01_0200
	bash infra/mac/restore.sh "$(FROM)"
