# Observability stack

Prometheus + Grafana + Alertmanager for the VPS.

![Grafana — Observability Overview](docs/observability-overview.jpeg)

```
node-exporter ─┐
cAdvisor ──────┤
blackbox ──────┼──▶ Prometheus ──▶ Alertmanager ──▶ Telegram
prometheus ────┘         │
                         ▼
                      Grafana
```

## Services

| Service | Purpose | Host access |
|---|---|---|
| `prometheus` | metrics database + rules | `http://100.79.85.72:19090` (tailnet only) |
| `grafana` | dashboards | `http://100.79.85.72:13001` (tailnet only) |
| `alertmanager` | alert routing | `127.0.0.1:19093` |
| `node-exporter` | VPS CPU / RAM / disk / network | `127.0.0.1:19100` |
| `cadvisor` | per-container metrics | `127.0.0.1:18080` |
| `blackbox` | HTTP / TLS probes | internal |
| `hermes-cron-exporter` | Hermes cron job status → node-exporter textfile | internal |

## Scrape targets (12)

| Job | Target | Source |
|---|---|---|
| `prometheus` | `localhost:9090` | self |
| `node` | `node-exporter:9100` | host metrics |
| `cadvisor` | `cadvisor:8080` | container metrics |
| `alertmanager` | `alertmanager:9093` | alerting |
| `infra-map` | `infra-map-app-1:4000` | app `/metrics` |
| `shorten` | `shorten-app-1:3000` | app `/metrics` |
| `links` | `links:8080` | app `/metrics` |
| `market-report` | `market-report:9101` | scheduler metrics |
| `blackbox-http` | shorten `/health` | HTTP probe (200) |
| `blackbox-http` | grafana `/api/health` | HTTP probe (200) |
| `blackbox-http` | links `/health` | HTTP probe (200) |
| `blackbox-basic-auth` | infra `/` | HTTP probe (401) |

All four HTTP probes are expected to pass; the `infra` probe intentionally
matches a 401 response because the app is protected by Basic Auth.

![HTTP probe duration](docs/http-probes.jpeg)

App containers are reached over their own compose networks (declared as external
in `docker-compose.yml`), so metrics are never exposed publicly.

## Alert rules (10)

| Group | Alert | Condition |
|---|---|---|
| availability | `TargetDown` | `up == 0` for 2m |
| availability | `ProbeFailing` | `probe_success == 0` for 2m |
| availability | `CertificateExpiringSoon` | TLS expires in < 14 days |
| applications | `AppHighErrorRate` | 5xx share > 5% for 2m |
| applications | `AppHighLatency` | p95 > 2s for 5m (excludes `/api/metrics`) |
| automation | `HermesCronJobOverdue` | scheduled run > 1h late |
| automation | `HermesCronJobFailing` | last run not ok for 15m |
| resources | `HighCpuUsage` | CPU > 85% for 5m |
| resources | `HighMemoryUsage` | memory > 90% for 5m |
| resources | `DiskFillingUp` | disk > 85% for 10m |

## Runbook

```bash
# are targets healthy?
curl -s http://100.79.85.72:19090/api/v1/targets | jq '.data.activeTargets[].health' | sort | uniq -c

# what is firing?
curl -s http://100.79.85.72:19090/api/v1/alerts | jq '.data.alerts[] | {name: .labels.alertname, state}'

# reload after editing rules (on the host)
cd ~/observability && docker compose restart prometheus
```

## Grafana

- URL: http://100.79.85.72:13001 (reachable only from devices in the tailnet)
- User: `prince`
- Password: `GRAFANA_ADMIN_PASSWORD` in `.env`
- Dashboard is provisioned automatically: **Observability Overview**

## Prometheus

- Scrape interval: 15s
- Retention: 15 days
- Rules: `prometheus/alerts.yml`
- Alerts: CPU > 85%, memory > 90%, disk > 85%, target down, probe failing,
  certificate expiring within 14 days, app 5xx/latency, Hermes cron overdue/failing

## Hermes cron metrics

`hermes-cron-exporter` reads `/root/.hermes/cron/jobs.json` and the executions DB
on the host, then writes `hermes_cron.prom` into `/var/lib/node_exporter/textfile`.
node-exporter serves it through the textfile collector:

```
hermes_cron_job_enabled{cronjob="prince-internship-daily"}
hermes_cron_job_last_run_timestamp_seconds{cronjob="..."}
hermes_cron_job_last_success_timestamp_seconds{cronjob="..."}
hermes_cron_job_next_run_timestamp_seconds{cronjob="..."}
hermes_cron_job_last_ok{cronjob="..."}
hermes_cron_job_failure_streak{cronjob="..."}
```

Alerts: `HermesCronJobOverdue` (>1h late) and `HermesCronJobFailing`.

## Hermes on-call & auto-heal

Host-side scripts in `/root/.hermes/scripts/` (copies in `observability/scripts/`):

- `hermes_docker_oncall.py` — read-only on-call context for firing alerts.
  Hermes job `prince-docker-oncall` (`*/10 * * * *`, monitor mode).
  Prints `NO_ALERTS`, `COOLDOWN`, or alert details + container inspect/logs/stats
  + host metrics for the LLM to summarise. Read-only with respect to Docker and
  Prometheus; it writes a cooldown state file at
  `/root/.hermes/docker-oncall-state.json`.
- `hermes_docker_autorestart.py` — guardrailed auto-heal.
  Hermes job `prince-docker-autorestart` (`*/2 * * * *`, no-agent).
  Two-phase: announces a pending `start`/`restart` (~2 min), then acts if the
  container is still unhealthy. The pending phase does not re-check that the
  alert is still firing.
  Allowlist: `shorten-app-1`, `infra-map-app-1`, `market-report`.
  Limits: 30 min per-container cooldown, max 3 actions/hour, skips containers
  started within the last 3 minutes (deploys).
  Controls: `touch /root/.hermes/docker-autorestart.disabled` (disable),
  `touch /root/.hermes/docker-autorestart.cancel` (cancel pending action).
  Audit log: `/root/.hermes/state/docker_autorestart.jsonl`.
- `hermes_docker_autorestart_rollback.py` — list recent actions, or
  `--confirm` to undo the latest start (`docker stop <container>`).

## Telegram alerts

Alertmanager sends to Telegram using `TELEGRAM_BOT_TOKEN` and
`TELEGRAM_CHAT_ID`. `send_resolved: true` means recovery messages are sent too.

## Deploy

```bash
cd ~/observability
docker compose up -d
```

The GitHub Actions workflow `Observability` runs on the VPS self-hosted runner
and writes `.env` from repository secrets.

## Useful commands

```bash
cd ~/observability
docker compose ps
docker compose logs -f prometheus
docker compose logs -f grafana

curl -s http://100.79.85.72:19090/-/ready
curl -s http://100.79.85.72:19090/api/v1/targets
curl -s http://100.79.85.72:13001/api/health
```

## Notes

- Prometheus is not exposed publicly; use Grafana or an SSH tunnel.
- cAdvisor runs privileged because it reads container and host cgroups.
- Grafana sign-up is disabled.
