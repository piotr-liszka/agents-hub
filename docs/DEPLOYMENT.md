# Deployment

agents-hub is **local-first, server-capable**. It runs unchanged on loopback
(the default), and the same build can optionally be exposed as a single-process
server. This document covers both modes, the access-token gate, single-origin
serving, the production container, and the options for reaching a loopback
daemon remotely.

> **The most important caveat first.** agents-hub drives your agent CLIs
> (`claude`, `gemini`, `cursor-agent`) using _your existing local logins_, and
> it operates on _your git repositories_. The CLIs, their auth, and the target
> repos must therefore be present and reachable **wherever the daemon runs**.
> Realistically that means your own machine, or a box you have explicitly logged
> the CLIs into and cloned the repos onto. The production container described
> here is the **daemon + dashboard tier** — it is _not_ the agent execution
> sandbox (that is `infra/agent.Dockerfile`).

## Two modes

### Loopback (default)

Out of the box the daemon binds `127.0.0.1:3007` and the dashboard runs on the
Angular dev server (`127.0.0.1:4207`). Nothing is reachable off the machine, so
there is no login — a single local **guest** identity is used. This is the
`pnpm start` path and needs no extra configuration.

```
API_HOST=127.0.0.1   # default
API_PORT=3007        # default
LOCAL_ACCESS_TOKEN=  # empty = open (loopback)
```

### Server mode

To make the daemon reachable beyond loopback (a container, a LAN box, a tunnel
endpoint) two things change:

1. **Bind a routable interface** — `API_HOST=0.0.0.0` (already honored by
   `apps/api/src/main.ts`).
2. **Set an access token** — `LOCAL_ACCESS_TOKEN=<secret>`. Without this, a
   non-loopback bind is open to anyone who can reach the port.

## The access-token gate

When `LOCAL_ACCESS_TOKEN` is **set**, every entry point requires it; when it is
**unset**, everything is open (the loopback default). Both surfaces are covered:

- **REST** — `GuestAuthGuard` (global `APP_GUARD`, `libs/server-auth`) requires
  the token via the `x-access-token` header or `?token=` query param. Missing or
  wrong → `401`.
- **WebSocket** (`/ws`, `apps/api/.../realtime.gateway.ts`) — gateways bypass the
  HTTP guard, so the gateway enforces the same token itself. Supply it either on
  the connection URL query (`ws://host:3007/ws?token=<secret>`) or on the first
  `subscribe` frame (`{ "type": "subscribe", "runId": "*", "token": "<secret>" }`).
  A connection that tries to subscribe without a valid token is closed with code
  `4401` and never streams. With the token unset, the WS is open exactly as
  before.

```bash
# REST
curl http://host:3007/api/health                       # 401 (token set, none given)
curl http://host:3007/api/health?token=secret          # 200
curl -H 'x-access-token: secret' http://host:3007/api/health  # 200
```

## Single-origin production serving

In dev, two processes serve two ports (api 3007 + Angular dev server 4207, which
proxies `/api` and `/ws`). In production that is one process on one port: the
daemon also serves the **built Angular bundle** from the same origin.

Enable it with `SERVE_WEB=true` (or `NODE_ENV=production`). The daemon then:

- serves static assets from the built web bundle (`WEB_DIST`, default
  `<cwd>/dist/apps/web/browser`), and
- adds an **SPA fallback**: any `GET` that is not under `/api`, is not the `/ws`
  upgrade, and is not a real static asset returns `index.html` — so deep links
  like `/runs/abc` survive a hard refresh.

Dev is unaffected: with `SERVE_WEB` unset the daemon serves only `/api` + `/ws`
and the Angular dev server keeps serving the UI.

### Build + run locally (no Docker)

```bash
pnpm build:all                       # nx run-many -t build -p api web
SERVE_WEB=true pnpm start:prod       # = SERVE_WEB=true node dist/apps/api/main.js
# → http://127.0.0.1:3007  (UI, /api, /ws all on one port)
```

Build outputs:

| App | Output                   | Entry / root                       |
| --- | ------------------------ | ---------------------------------- |
| api | `dist/apps/api/`         | `dist/apps/api/main.js`            |
| web | `dist/apps/web/browser/` | `dist/apps/web/browser/index.html` |

Set `WEB_DIST` to an absolute path if you run the daemon from a different working
directory than the repo root.

## Production container

`infra/Dockerfile` is a multi-stage build:

1. **build** (`node:22-bookworm-slim`) — `corepack enable`,
   `pnpm install --frozen-lockfile`, then `npx nx build api && npx nx build web`.
2. **runtime** — copies the api build (`dist/apps/api`, with its pruned
   `package.json`) + production `node_modules`, and the web bundle
   (`dist/apps/web/browser`); runs `node dist/apps/api/main.js` with
   `SERVE_WEB=true`, `API_HOST=0.0.0.0`, `WEB_DIST=/app/dist/apps/web/browser` on
   port 3007.

```bash
docker build -t agents-hub -f infra/Dockerfile .
docker run --rm -p 3007:3007 \
  -v "$PWD/.data-prod:/app/.data" \
  -e LOCAL_ACCESS_TOKEN=changeme \
  agents-hub
```

The daemon stores its database in an embedded SQLite file at
`/app/.data/agents-hub.sqlite`; mount a volume there (as above) to persist it.

### Compose (single-origin daemon)

`infra/local/docker-compose.prod.yml` brings up the daemon image on one port,
backed by an embedded SQLite database persisted on a bind-mounted volume
(`infra/local/.data-prod`). It uses the project name `agents-hub-prod` so it
never collides with the dev compose.

```bash
# Optionally: export LOCAL_ACCESS_TOKEN=changeme
pnpm infra:prod:up        # docker compose -f infra/local/docker-compose.prod.yml up -d --build --wait
open http://127.0.0.1:3007
pnpm infra:prod:down
```

The `api` service stores its database at `/app/.data/agents-hub.sqlite` on the
mounted volume. Initialize the schema in that volume before first boot by running
migrations against the same file:

```bash
DATABASE_PATH=infra/local/.data-prod/agents-hub.sqlite pnpm db:migrate
```

## Reaching a loopback daemon remotely (documented, not built)

If you would rather keep the daemon on loopback and reach it from elsewhere
without exposing a port, tunnel to it instead of binding `0.0.0.0`:

- **SSH tunnel** — forward the loopback port over SSH:

  ```bash
  ssh -N -L 3007:127.0.0.1:3007 you@your-box
  # then browse http://127.0.0.1:3007 locally
  ```

  The daemon stays loopback-only; only your authenticated SSH session reaches it.

- **Tailscale (or any WireGuard mesh)** — join the daemon's host to your tailnet
  and reach it on its tailnet IP. Bind `API_HOST` to the tailnet interface (or
  `0.0.0.0`) and **set `LOCAL_ACCESS_TOKEN`** so only token-bearing clients on the
  tailnet can use it.

In every non-loopback case: **set `LOCAL_ACCESS_TOKEN`**. It is the single switch
that flips both the REST and WS surfaces from open to authenticated.
