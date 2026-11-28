# One image recipe for every Node service on the Mac (api, workers, web).
#
#   docker build -f infra/compose/node.Dockerfile --build-arg APP=api .
#
# Kept simple on purpose: copy the repo, install, build the one app. The image
# is bigger than a hand-tuned multi-stage build, but it is easy to read and debug,
# and image size does not matter much on a single Mac.

FROM node:22-bookworm-slim

RUN corepack enable
WORKDIR /repo

# Install dependencies first (cached until a package.json or the lockfile changes).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/workers/package.json apps/workers/
COPY apps/web/package.json apps/web/
COPY apps/comfy-gateway/package.json apps/comfy-gateway/
COPY packages/core/package.json packages/core/
COPY packages/contracts/package.json packages/contracts/
COPY packages/telemetry/package.json packages/telemetry/
COPY packages/db/package.json packages/db/
COPY packages/storage/package.json packages/storage/
RUN pnpm install --frozen-lockfile

# Then the source, and build only the app this image is for.
COPY . .
ARG APP
ENV APP=${APP} NODE_ENV=production REPO_ROOT=/repo
RUN pnpm --filter "@kids/${APP}" build

# web runs with `next start`; api and workers run their bundled dist/index.js.
CMD ["sh", "-c", "if [ \"$APP\" = web ]; then pnpm --filter @kids/web start; else node apps/$APP/dist/index.js; fi"]
