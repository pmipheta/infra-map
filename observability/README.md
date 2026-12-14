# Observability stack

Prometheus + Grafana + Alertmanager for the VPS.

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
  + host metrics for the LLM to summarise. Never changes anything.
- `hermes_docker_autorestart.py` — guardrailed auto-heal.
  Hermes job `prince-docker-autorestart` (`*/2 * * * *`, no-agent).
  Two-phase: announces a pending `start`/`restart` (~2 min), then acts only if
  the alert is still firing and the container is still unhealthy.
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
curl -s http://127.0.0.1:13001/api/health
```

## Notes

- Prometheus is not exposed publicly; use Grafana or an SSH tunnel.
- cAdvisor runs privileged because it reads container and host cgroups.
- Grafana sign-up is disabled.
