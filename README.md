# infra-map

[![CI](https://github.com/pmipheta/infra-map/actions/workflows/ci.yml/badge.svg)](https://github.com/pmipheta/infra-map/actions/workflows/ci.yml)

Live infrastructure topology visualizer — discovers Docker containers, infers dependencies, and streams health updates to an interactive map.

![infra-map graph view](docs/images/graph.png)

**Container image:** `ghcr.io/pmipheta/infra-map` (tag `sha-<commit>` / `latest`)

**Live dashboard:** <https://infra.srv1971066.hstgr.cloud/> — **public read-only** for topology, health, metrics, history and diffs. No password is needed to view. Click **Admin sign in** for restricted container details, logs and changes; admin credentials are managed privately.

📐 **[Architecture guide with diagrams →](docs/ARCHITECTURE.md)**

```
Docker API → graph builder → WebSocket → React Flow
```

## Features

- **Auto-discovery** of containers via the Docker API
- **Dependency inference** from `depends_on` labels and environment variables
- **Live updates** over WebSocket when containers start, stop, or die
- **Health-aware nodes** (healthy / unhealthy / starting / unknown)
- **Grouped topology** per Compose project
- **Draggable nodes** with positions preserved and a reset-layout button
- **Container detail panel** with masked environment variables, ports, and recent logs
- **CPU / memory overlay** from the Docker stats API
- **Blast radius** — click a service to see what depends on it
- **Search / filter** across services, images, groups, and status
- **Project filter** to focus on one Compose stack
- **Light / dark theme**
- **Snapshot history** with time travel and diff (added / removed / changed)
- **Deployment markers** linking snapshots to the deployed commit
- **Drift detection** against a pinned baseline snapshot
- **Alert webhook** when a container becomes unhealthy
- **Read-only Docker access** through `docker-socket-proxy`
- **Public read-only view** with Basic-Auth-protected admin actions

## Architecture

```
┌──────────────────┐
│ Docker daemon    │
└────────┬─────────┘
         │ read-only API
         ▼
┌──────────────────┐      ┌─────────────────┐
│ socket-proxy     │─────▶│ API + WebSocket │
└──────────────────┘      └────────┬────────┘
                                   │
                                   ▼
                          ┌─────────────────┐
                          │ React + Flow    │
                          └─────────────────┘
```

## Observability

A separate Prometheus + Grafana stack lives in [`observability/`](observability/README.md).

- Grafana: http://100.79.85.72:13001 (Tailscale only — not on the public internet)
- Prometheus: http://100.79.85.72:19090 (Tailscale only)
- Exporters: node-exporter, cAdvisor, blackbox
- App metrics: `/metrics` on both apps (Prometheus scrapes them over the compose networks)
- Telegram alerts via Alertmanager

`/metrics` is deliberately excluded from the Traefik router, so it is never
available over the public hostname. The Compose file still publishes the app on
`127.0.0.1:14000` for host-side smoke tests, so `/metrics` is reachable there too.

To see alerting actually work, run the **Alert Drill** workflow with a target of
`shorten` or `infra-map` — it stops the app, waits for a firing alert, holds it
long enough for Alertmanager to send the Telegram message, then restarts it,
waits for firing alerts to clear, and checks that the app is healthy. It does
not verify that the target's own alert fired or resolved.

## Tests

```bash
npm test          # vitest: diff, graph inference, logs, store, alerts, metrics cache
npm run build     # compile TypeScript
```

CI runs tests and builds for pushes to `main`, pull requests, and manual runs.
Non-PR runs build and push the Docker image to GHCR as
`ghcr.io/pmipheta/infra-map:sha-<commit>`; `main` also updates `latest`. On
`main`, a deploy job runs on the VPS self-hosted runner, pulls that exact image
tag, recreates the stack, smoke-tests it, and records a deployment marker. No
build happens on the VPS.

## Run locally

```bash
# 1) read-only Docker API proxy
docker compose -f docker-compose.dev.yml up -d

# 2) API + WebSocket
npm install
npm run server:dev

# 3) UI
cd web
npm install
npm run dev
```

Open http://127.0.0.1:5173

Demo stack (optional):

```bash
docker compose -f demo/docker-compose.yml up -d
```

## Deploy

```bash
export IMAGE_TAG=sha-<commit>   # or latest
docker compose -f docker-compose.prod.yml pull app
docker compose -f docker-compose.prod.yml up -d --no-build
```

### Rollback

Every deploy is tagged with its full commit SHA in GHCR, so a bad release is
undone by running an older tag — no rebuild, no Git revert:

```bash
export IMAGE_TAG=sha-<previous-commit>
docker compose -f docker-compose.prod.yml pull app
docker compose -f docker-compose.prod.yml up -d --no-build
```

Or trigger the **Rollback** workflow in Actions with the tag you want.

Production uses two HTTPS routers on `infra.srv1971066.hstgr.cloud` with the `letsencrypt` resolver:

- **`infra-public`** — no password: browser UI/assets, `/api/graph`, `/api/metrics`, `/api/snapshots`, `/api/deployments`, `/api/diff`, `/api/drift`, the `/ws` WebSocket for read-only topology views, and the credential-check-only `/api/admin/session` capability probe.
- **`infra-admin`** — requires `infra-auth` Basic Auth: every write, `/api/containers/*` details and logs and `/metrics`.

The public UI starts in read-only mode. **Admin sign in** probes the protected session endpoint and keeps the Basic credential only in tab-scoped `sessionStorage`. Restricted controls remain hidden until sign-in succeeds.

The htpasswd hash is **not stored in Git**. The tracked Compose file reads it from the ignored, owner-only `.env`:

```env
INFRA_BASIC_AUTH_HASH='prince:$2y$12$...'
```

Change the password interactively so the plaintext does not enter shell history:

```bash
read -rsp 'New infra-map admin password: ' INFRA_PASSWORD; echo
INFRA_HASH=$(printf '%s\n' "$INFRA_PASSWORD" | docker run --rm -i httpd:2.4-alpine htpasswd -niB -C 12 prince)
unset INFRA_PASSWORD
printf '%s\n' "$INFRA_HASH"
```

Place that full `prince:$2y$...` line as `INFRA_BASIC_AUTH_HASH='...'` in `/home/deployer/infra-map/.env` (mode 600; keep the single quotes so Compose preserves the dollar signs). Then recreate the app:

```bash
docker compose -f docker-compose.prod.yml up -d --force-recreate app
```

The hash is rendered into the `infra-auth` middleware label and passed to the app only for its credential-checking session probe. `.env` is ignored by Git and excluded from the deployment sync by the existing workflow.

## Alerts

The server posts when a container transitions to unhealthy (5 minute
cooldown), and when it recovers. Telegram and generic webhooks are supported.

### Telegram

1. Create a bot with **@BotFather** and copy the token.
2. Send any message to your new bot.
3. Open `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy
   `result[0].message.chat.id`.
4. Create `.env` next to `docker-compose.prod.yml`:

```env
TELEGRAM_BOT_TOKEN=123456:ABC...
TELEGRAM_CHAT_ID=123456789
```

5. Restart:

```bash
docker compose -f docker-compose.prod.yml up -d
```

6. Send a test:

```bash
curl -u prince:PASSWORD -X POST \
  https://infra.srv1971066.hstgr.cloud/api/alerts/test
```

### Generic webhook (Discord / Slack)

```env
ALERT_WEBHOOK_URL=https://discord.com/api/webhooks/...
```

Both channels can be enabled at the same time.

## API

Public read-only routes: `GET /api/graph`, `/api/metrics`, `/api/snapshots`, `/api/snapshots/:id`, `/api/deployments`, `/api/diff`, `/api/drift` and `WS /ws`. Every POST, plus `/api/containers/*` and `/metrics`, requires admin credentials. `GET /api/admin/session` is public and returns `{authenticated:boolean}` after verifying the supplied Basic header against the private hash.

| Method | Path | Description |
|---|---|---|
| GET | `/api/graph` | Current topology |
| GET | `/api/containers/:id` | Container details (env masked) |
| GET | `/api/containers/:id/logs` | Last N log lines |
| GET | `/api/metrics` | CPU / memory for running containers |
| GET | `/api/snapshots` | Snapshot list |
| POST | `/api/snapshots` | Capture a snapshot now |
| GET | `/api/snapshots/:id` | Full snapshot graph |
| GET | `/api/deployments` | Deployment markers |
| POST | `/api/deployments` | Record a deploy (`sha`, `project`) |
| GET | `/api/diff?from=ID&to=ID` | Diff two graphs (omit `to` for current) |
| POST | `/api/baseline` | Pin current state (or `{ "id": "..." }`) |
| GET | `/api/drift` | Diff against the pinned baseline |
| POST | `/api/alerts/test` | Send a test alert |
| WS | `/ws` | Live graph updates |

## Security

- The app never mounts the Docker socket directly; it talks to a socket proxy
  that only exposes read-only endpoints.
- Environment variables are masked in the detail panel (`PASSWORD`, `TOKEN`,
  `SECRET`, `KEY`, `AUTH`, and passwords inside URLs).
- The dashboard is **public read-only**: anyone can inspect the topology and public metrics without credentials. Container details/logs and all mutations require Basic Auth at Traefik's admin router.
- The admin htpasswd hash comes from the private `.env`, not from tracked Compose. The public `/api/admin/session` probe checks submitted credentials with bcrypt and returns only a boolean; a wrong password never triggers a native browser auth popup and no admin data or hash is returned.