# agents-hub — production daemon + dashboard image (single origin, one port).
#
# This builds the orchestrator daemon (apps/api) and the Angular dashboard
# (apps/web) and serves BOTH from one Node process on one port (default 3007)
# via SERVE_WEB=true (NestExpress useStaticAssets + SPA fallback).
#
# Build:
#   docker build -t agents-hub -f infra/Dockerfile .
# Run (persist the embedded SQLite database on a mounted volume):
#   docker run --rm -p 3007:3007 \
#     -v "$PWD/.data-prod:/app/.data" \
#     -e LOCAL_ACCESS_TOKEN=changeme \
#     agents-hub
#
# IMPORTANT: this image is the daemon + UI, NOT the agent sandbox. The agent
# CLIs (claude/gemini/cursor-agent), their logged-in auth, and the target git
# repos must be present and reachable WHERE THIS RUNS — realistically the user's
# own machine or a box they have logged the CLIs into. The per-run agent
# execution sandbox is a separate image: infra/agent.Dockerfile.

# ── Stage 1: build api + web from the full workspace ────────────────────────
FROM node:22-bookworm-slim AS build
WORKDIR /app

# corepack provides the pinned pnpm from package.json's packageManager field.
RUN corepack enable

# Install deps first (cached layer) using only the manifests + lockfile.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# Bring in the rest of the workspace and build both apps.
COPY . .
RUN npx nx build api && npx nx build web

# Reduce node_modules to production deps for the runtime stage. The api bundle
# resolves a few drivers dynamically at runtime (typeorm -> better-sqlite3,
# platform-ws -> ws), so we copy the resolved production tree wholesale rather
# than re-deriving it from the pruned dist package.json (which omits those
# optional/transitive drivers). better-sqlite3's native binary is built here on
# the same base image as the runtime stage, so it copies over intact. pnpm's
# store is symlinked, so the whole node_modules (incl .pnpm) moves together.
RUN pnpm install --frozen-lockfile --prod

# ── Stage 2: lean runtime image — api build + web bundle + prod node_modules ─
FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

# api build output (self-contained main.js + generated package.json).
COPY --from=build /app/dist/apps/api/ ./dist/apps/api/
# The built Angular browser bundle, served from the same origin as /api + /ws.
COPY --from=build /app/dist/apps/web/browser/ ./dist/apps/web/browser/
# Production node_modules (resolves pg/ws/express + the rest at runtime).
COPY --from=build /app/node_modules/ ./node_modules/

# Single origin: serve api + the web bundle on one port. API_HOST=0.0.0.0 so the
# container is reachable from outside; WEB_DIST points the daemon at the bundle.
ENV SERVE_WEB=true \
    API_HOST=0.0.0.0 \
    API_PORT=3007 \
    WEB_DIST=/app/dist/apps/web/browser \
    DATABASE_PATH=/app/.data/agents-hub.sqlite

# The embedded SQLite database lives here; mount a volume to persist it across
# container restarts (the dir must exist before the daemon opens the file).
RUN mkdir -p /app/.data
VOLUME ["/app/.data"]

EXPOSE 3007
CMD ["node", "dist/apps/api/main.js"]
