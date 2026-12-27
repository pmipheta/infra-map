# Architecture — infra-map

Live infrastructure topology visualizer for Docker.

---

## 1. Overview

```
Browser ──HTTPS──▶ Traefik ──▶ Express + WebSocket ──▶ Docker socket proxy ──▶ Docker daemon
                                      │
                                      ├─ graph builder
                                      ├─ snapshot store (JSON)
                                      ├─ diff engine
                                      ├─ metrics (Docker stats)
                                      ├─ logs (Docker logs)
                                      └─ alerts (Telegram / webhook)
```

The app is split into two runtimes:

| Runtime | Role |
|---|---|
| **Backend** (Node/TypeScript) | discovers Docker state, streams changes, stores history, sends alerts |
| **Frontend** (React + React Flow) | renders the topology, detail panel, history, filters, themes |

---

## 2. Components

| File | Responsibility |
|---|---|
| `src/server.ts` | HTTP API, static frontend, wiring |
| `src/graph.ts` | Docker discovery + dependency inference |
| `src/events.ts` | Docker event stream parser |
| `src/ws.ts` | WebSocket server + debounced broadcast |
| `src/store.ts` | snapshot persistence + baseline metadata |
| `src/diff.ts` | graph diff (added / removed / changed) |
| `src/metrics.ts` | one-shot Docker stats → CPU / memory |
| `src/logs.ts` | Docker multiplexed log decoder |
| `src/alerts.ts` | Telegram + webhook alerting |
| `web/src/useGraph.ts` | WebSocket client + reconnect |
| `web/src/useMetrics.ts` | metrics polling hook |
| `web/src/App.tsx` | layout, groups, filters, blast radius, time travel |
| `web/src/nodes/*` | custom React Flow nodes |
| `web/src/DetailPanel.tsx` | details + logs tabs |
| `web/src/SnapshotPanel.tsx` | history, time travel, diff, baseline |

---

## 3. Production topology

```mermaid
flowchart LR
  U[Browser] -->|HTTPS: public safe reads| T[Traefik<br/>host network]
  U[Browser] -->|HTTPS + Basic Auth: admin/logs/writes| T
  T -->|web network| A[infra-map app<br/>Express + WS]
  A -->|tcp://socket-proxy:2375| P[docker-socket-proxy]
  P -->|/var/run/docker.sock read-only| D[Docker daemon]
  A -->|volume /app/data| V[(snapshots.json<br/>meta.json)]
  A -.->|alerts| TG[Telegram Bot API]
  A -.->|alerts| WH[Webhook / Discord]
```

Docker on the VPS also runs Traefik, the URL shortener, Gitea, Uptime Kuma, and
other services. The dashboard sees all of them because it reads the Docker API.

---

## 3.1 Observability stack

A second Compose project (`observability`) runs alongside the app:

```mermaid
flowchart LR
  NE[node-exporter] --> P[Prometheus]
  CA[cAdvisor] --> P
  BB[blackbox] --> P
  P --> AM[Alertmanager] --> TG[Telegram]
  P --> G[Grafana]
  G -->|HTTP on tailnet| U[Browser]
```

- Prometheus scrapes every 15s and keeps 15 days.
- Alert rules: target down, probe failing, high CPU/memory/disk, certificate
  expiring soon.
- Grafana and Prometheus bind only to the tailnet address `100.79.85.72`;
  Alertmanager binds only to `127.0.0.1`. Grafana is not routed through Traefik.
- The `Observability` workflow deploys this stack on the self-hosted runner.

---

## 4. Live update flow

```mermaid
sequenceDiagram
  participant D as Docker daemon
  participant E as events.ts
  participant W as ws.ts
  participant G as graph.ts
  participant S as store.ts
  participant C as Browser

  D-->>E: container start / stop / die
  E-->>W: parsed event
  W->>W: debounce 300 ms
  W->>G: buildGraph()
  G->>D: listContainers / inspect
  G-->>W: nodes + edges + groups
  W-->>C: { type: "graph", data }
  W->>S: addSnapshot() (dedup + 5 s floor)
  W->>W: checkAlerts()
```

Key points:

- **Debounce 300 ms** — Docker emits several events per action.
- **Full graph broadcast** — simple and correct for tens of containers.
- **Snapshots** — event-driven snapshots are deduplicated by SHA-1 at most once
  every 5 seconds; manual captures, baseline pins, deployment markers, and
  startup bypass these checks.
- **Alerts** — evaluated on each refresh, with a 5 minute per-container cooldown.

---

## 5. Discovery and dependency inference

### Nodes

From `GET /containers/json?all=1`:

- `id` — container ID
- `label` — Compose service name, otherwise container name
- `image`
- `status` — running / exited / created
- `health` — derived from Docker health status
- `group` — Compose project name, otherwise `standalone`

### Edges

| Source | Rule |
|---|---|
| Compose labels | `com.docker.compose.depends_on` |
| Environment | values containing another service name, e.g. `postgres://…@db:5432` |
| (future) traffic | eBPF / connection tracking |

Containers are grouped by the `com.docker.compose.project` label (default
`standalone`), not by network membership.

```mermaid
flowchart LR
  web -->|depends_on| db
  web -->|env DATABASE_URL| db
  web -->|env REDIS_URL| redis
```

---

## 6. Graph JSON

```json
{
  "nodes": [
    {
      "id": "container-id",
      "label": "db",
      "kind": "container",
      "group": "demo",
      "status": "running",
      "health": "healthy",
      "image": "postgres:16-alpine"
    }
  ],
  "edges": [
    { "source": "web-id", "target": "db-id", "kind": "depends_on" }
  ],
  "groups": [{ "id": "demo", "label": "demo" }]
}
```

---

## 7. Snapshots, diff, baseline, drift

```mermaid
sequenceDiagram
  participant A as app
  participant S as store
  participant F as filesystem

  A->>S: addSnapshot(graph)
  S->>S: hash(graph)
  alt same hash or < 5 s
    S-->>A: return last snapshot
  else changed
    S->>F: write snapshots.json.tmp
    S->>F: rename → snapshots.json
  end
```

- Max 100 snapshots, stored in a named volume.
- `meta.json` stores the pinned **baseline** ID.
- `deployments.json` stores deploy markers (`sha`, `project`, `snapshotId`).
  The CD job posts to `/api/deployments` after a successful deploy, which
  forces a snapshot and links it to the commit.
- `GET /api/diff?from=X` compares snapshot X with the current graph.
- `GET /api/drift` compares the pinned baseline with the current graph.

Diff compares by node ID:

- **added** — in current, not in baseline
- **removed** — in baseline, not in current
- **changed** — same ID but status / health / image changed

> Recreating a container changes its ID, so it appears as removed + added. This
> is accurate: it is a different container instance.

---

## 8. Metrics

`collectMetrics()` calls the one-shot Docker stats endpoint for running
containers:

```
cpu %  = (cpu_delta / system_delta) × online_cpus × 100
memory = usage − inactive_file (or cache)
limit  = memory_stats.limit
```

Results are cached server-side for 10 seconds and polled by the UI every
5 seconds when the metrics toggle is enabled.

---

## 9. Logs

Docker multiplexes stdout/stderr frames with an 8-byte header:

```
[stream type: 1][0][0][0][size: 4 bytes BE][payload]
```

`decodeDockerLogs()` reads each frame and concatenates the payloads. TTY
containers (no header) fall back to raw UTF-8.

---

## 10. Alerts

```mermaid
stateDiagram-v2
  [*] --> Healthy
  Healthy --> Unhealthy: health == unhealthy
  Unhealthy --> Alerted: send Telegram/webhook
  Alerted --> Unhealthy: cooldown 5 min
  Alerted --> Healthy: recovered
  Healthy --> Healthy: no change
```

- Channels: Telegram (`TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`) and/or
  `ALERT_WEBHOOK_URL`.
- Test endpoint: `POST /api/alerts/test`.
- Both channels can run at the same time.

---

## 11. Frontend state

```mermaid
flowchart TD
  WS[useGraph] -->|graph| App
  API[/api/graph] -->|initial| WS
  App -->|filtered graph| Layout
  Layout --> ReactFlow
  App -->|selected node| DetailPanel
  App -->|historyOpen| SnapshotPanel
  SnapshotPanel -->|view snapshot| App
  SnapshotPanel -->|diff| App
  useMetrics -->|cpu/mem| Layout
  App -->|blast radius| Layout
```

- `displayGraph = viewingSnapshot?.graph ?? liveGraph`
- Search filters nodes, edges, and groups together.
- Layout is computed per Compose group with dagre, groups are arranged horizontally.
- Dragged node positions are stored in a ref keyed by node ID and override the
  computed layout until "Reset layout" is pressed.
- Blast radius walks reverse edges from the selected node (what depends on it).
- Ghost nodes keep removed containers on screen for 450 ms to fade out.

---

## 12. Security model

| Layer | Control |
|---|---|
| Edge | Traefik + Let's Encrypt. Public GET/WS allowlist is read-only; Basic Auth protects writes, container details/logs and `/metrics`. The app only bcrypt-verifies credentials for the public boolean `/api/admin/session` probe; Traefik enforces all protected routes. |
| Docker access | `tecnativa/docker-socket-proxy`, read-only endpoints only |
| App | non-root `node` user, entrypoint fixes `/app/data` ownership |
| Secrets | env values masked (`PASS`, `SECRET`, `TOKEN`, `KEY`, `AUTH`, URL passwords) |
| Network | app on `internal` + `web`; proxy only on `internal` |
| Data | snapshots in a named volume, not in the image |

> Mounting `/var/run/docker.sock` with `:ro` does **not** make the API
> read-only. The socket proxy is what restricts access to GET endpoints.

---

## 13. API

The public router allows read-only GET/WS paths plus `/api/admin/session`, which bcrypt-verifies supplied credentials and returns only `{authenticated:boolean}` (so wrong passwords do not trigger the browser's native auth dialog). Admin-gated routes require Basic Auth; a successful probe enables restricted controls in the UI.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/graph` | current topology |
| GET | `/api/containers/:id` | details, masked env |
| GET | `/api/containers/:id/logs` | last N log lines |
| GET | `/api/metrics` | CPU / memory |
| GET | `/api/snapshots` | snapshot list |
| POST | `/api/snapshots` | capture now |
| GET | `/api/snapshots/:id` | full snapshot graph |
| GET | `/api/deployments` | deployment markers |
| POST | `/api/deployments` | record a deploy (`sha`, `project`) |
| GET | `/api/diff?from=ID&to=ID` | graph diff |
| POST | `/api/baseline` | pin current state or `{ id }` |
| GET | `/api/drift` | diff vs baseline |
| POST | `/api/alerts/test` | test alert |
| WS | `/ws` | live graph |

---

## 14. Design decisions

| Decision | Why | Trade-off |
|---|---|---|
| Full graph broadcast | simple, consistent | more bytes as the graph grows |
| Docker events + debounce | near real-time without flooding | 300 ms delay |
| JSON file snapshots | zero dependencies, easy backup | not concurrent-write safe at scale |
| Docker socket proxy | least privilege | one extra container |
| Compose groups in UI | readable topology | no cross-group layout optimization |
| Telegram + webhook | reachable without extra infra | token management |
| No database | small footprint | retention is file-based |

---

## 15. Limitations

- Single Docker host.
- Dependency inference misses traffic-only relationships.
- Snapshots are full graphs, not deltas.
- No authentication inside the app (handled by Traefik).