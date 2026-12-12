# infra-map

Live infrastructure topology visualizer — discovers Docker containers, infers dependencies, and streams health updates to an interactive map.

```
Docker API → graph builder → WebSocket → React Flow
```

## Features

- **Auto-discovery** of containers and networks via the Docker API
- **Dependency inference** from `depends_on` labels and environment variables
- **Live updates** over WebSocket when containers start, stop, or die
- **Health-aware nodes** (healthy / unhealthy / starting / unknown)
- **Grouped topology** per Compose project
- **Container detail panel** with masked environment variables and ports
- **Read-only Docker access** through `docker-socket-proxy`
- **Basic Auth** via Traefik in production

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
docker compose -f docker-compose.prod.yml up -d --build
```

Production uses Traefik labels for routing and TLS:

- Host: `infra.srv1971066.hstgr.cloud`
- Entrypoint: `websecure`
- Cert resolver: `letsencrypt`
- Middleware: `infra-auth` (Basic Auth)

Change the password:

```bash
docker run --rm httpd:2.4-alpine htpasswd -nbB admin 'NEW_PASSWORD'
```

Then update `traefik.http.middlewares.infra-auth.basicauth.users` in
`docker-compose.prod.yml` (escape `$` as `$$` for Compose).

## Security

- The app never mounts the Docker socket directly; it talks to a socket proxy
  that only exposes read-only endpoints.
- Environment variables are masked in the detail panel (`PASSWORD`, `TOKEN`,
  `SECRET`, `KEY`, `AUTH`, and passwords inside URLs).
- The production dashboard is protected by Basic Auth at the proxy layer.

## Roadmap

- [ ] Snapshot history + diff view ("what changed since last deploy")
- [ ] Time-travel slider
- [ ] Container logs in the detail panel
- [ ] Latency/error overlays from Prometheus
- [ ] Multi-host support
