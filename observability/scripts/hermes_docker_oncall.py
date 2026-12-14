#!/usr/bin/env python3
"""Read-only on-call context builder for Hermes (level 3).

Checks Prometheus for firing alerts and prints:
  NO_ALERTS                       when nothing is firing (stable output)
  COOLDOWN <signature>            when the same alert set was reported recently
  ALERT_FETCH_FAILED ...          when Prometheus cannot be reached
  or a diagnostic context block   (alert details, container state, logs, stats,
                                   host metrics) for Hermes to summarise.

It never changes anything on the host or in Docker.
"""

from __future__ import annotations

import json
import os
import subprocess
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

PROMETHEUS_URL = os.environ.get("ONCALL_PROMETHEUS_URL", "http://100.79.85.72:19090").rstrip("/")
STATE_FILE = Path(os.environ.get("ONCALL_STATE_FILE", "/root/.hermes/docker-oncall-state.json"))
COOLDOWN_MINUTES = int(os.environ.get("ONCALL_COOLDOWN_MINUTES", "30"))
MOCK_FILE = os.environ.get("ONCALL_MOCK_ALERTS", "")
MAX_ALERTS = 5
LOG_TAIL = 25
MAX_LOG_CHARS = 300

JOB_TO_CONTAINER = {
    "infra-map": "infra-map-app-1",
    "shorten": "shorten-app-1",
}
PROBE_TARGETS = (
    ("infra.", "infra-map-app-1"),
    ("shorten.", "shorten-app-1"),
    ("grafana", "observability-grafana-1"),
)


def run(cmd: list[str], timeout: int = 12) -> str:
    try:
        result = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=timeout,
        )
        return result.stdout.strip()
    except Exception as exc:  # noqa: BLE001
        return f"(error: {exc})"


def docker(*args: str, timeout: int = 12) -> str:
    return run(["docker", *args], timeout=timeout)


def fetch_alerts() -> list[dict]:
    if MOCK_FILE:
        payload = json.loads(Path(MOCK_FILE).read_text(encoding="utf-8"))
        return payload.get("data", payload).get("alerts", [])
    request = urllib.request.Request(
        f"{PROMETHEUS_URL}/api/v1/alerts",
        headers={"User-Agent": "docker-oncall/1.0"},
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        payload = json.loads(response.read().decode("utf-8"))
    return payload.get("data", {}).get("alerts", [])


def alert_signature(alert: dict) -> str:
    labels = alert.get("labels", {})
    keys = ("alertname", "severity", "job", "instance", "cronjob", "mountpoint")
    return "|".join(f"{key}={labels.get(key, '')}" for key in keys)


def list_containers() -> list[str]:
    output = docker("ps", "-a", "--format", "{{.Names}}")
    return [line.strip() for line in output.splitlines() if line.strip() and "(error" not in line]


def containers_for_alert(alert: dict, known: list[str]) -> list[str]:
    labels = alert.get("labels", {})
    found: list[str] = []

    def add(name: str) -> None:
        if name in known and name not in found:
            found.append(name)

    instance = labels.get("instance", "")
    host = instance.split("://")[-1].split("/")[0].split(":")[0] if instance else ""
    if host:
        if host in known:
            add(host)
        else:
            for name in known:
                if name.startswith(host) or host in name:
                    add(name)
                    break

    job = labels.get("job", "")
    if job in JOB_TO_CONTAINER:
        add(JOB_TO_CONTAINER[job])

    if job.startswith("blackbox"):
        for needle, name in PROBE_TARGETS:
            if needle in instance:
                add(name)

    for needle, prefix in (
        ("cadvisor", "cadvisor"),
        ("alertmanager", "alertmanager"),
        ("prometheus", "prometheus"),
    ):
        if job == needle:
            for name in known:
                if prefix in name:
                    add(name)
                    break

    return found[:3]


def container_report(name: str) -> list[str]:
    raw = docker("inspect", name)
    try:
        info = json.loads(raw)[0]
    except Exception:  # noqa: BLE001
        return [f"  container {name}: inspect failed"]

    state = info.get("State", {}) or {}
    health = (state.get("Health") or {}).get("Status", "n/a")
    lines = [
        f"  container: {name}",
        f"    image: {(info.get('Config') or {}).get('Image')}",
        "    status: {}  health: {}  restarts: {}  oom_killed: {}  exit_code: {}".format(
            state.get("Status"), health, info.get("RestartCount"),
            state.get("OOMKilled"), state.get("ExitCode"),
        ),
        f"    started_at: {state.get('StartedAt')}",
    ]

    logs = docker("logs", "--tail", str(LOG_TAIL), name, timeout=10)
    if logs and "(error" not in logs:
        lines.append(f"    last {LOG_TAIL} log lines:")
        for line in logs.splitlines()[-LOG_TAIL:]:
            lines.append("      " + line[:MAX_LOG_CHARS])
    elif logs:
        lines.append(f"    logs: {logs}")

    stats = docker(
        "stats", "--no-stream",
        "--format", "{{.CPUPerc}} cpu, {{.MemUsage}} mem, {{.MemPerc}}",
        name, timeout=10,
    )
    if stats and "(error" not in stats:
        lines.append(f"    stats: {stats}")

    return lines


def hermes_job_report(cronjob: str) -> list[str]:
    try:
        data = json.loads(Path("/root/.hermes/cron/jobs.json").read_text(encoding="utf-8"))
        for job in data.get("jobs", []):
            if job.get("name") == cronjob:
                return [
                    f"  hermes job: {cronjob}",
                    "    enabled: {}  state: {}  last_status: {}".format(
                        job.get("enabled"), job.get("state"), job.get("last_status")
                    ),
                    "    last_run_at: {}  next_run_at: {}".format(
                        job.get("last_run_at"), job.get("next_run_at")
                    ),
                    f"    last_error: {job.get('last_error')}",
                ]
    except Exception:  # noqa: BLE001
        pass
    return []


def host_snapshot() -> list[str]:
    lines = []
    try:
        load = Path("/proc/loadavg").read_text().split()[:3]
        lines.append("host loadavg (1m 5m 15m): " + " ".join(load))
        mem: dict[str, int] = {}
        for row in Path("/proc/meminfo").read_text().splitlines():
            key, value = row.split(":", 1)
            mem[key] = int(value.strip().split()[0])
        total, available = mem.get("MemTotal", 0), mem.get("MemAvailable", 0)
        if total:
            used = (total - available) / total * 100
            lines.append(f"host memory: {used:.1f}% used ({available // 1024} MB free of {total // 1024} MB)")
        stat = os.statvfs("/")
        used_disk = (1 - stat.f_bavail / stat.f_blocks) * 100
        lines.append(f"host disk /: {used_disk:.1f}% used")
    except Exception as exc:  # noqa: BLE001
        lines.append(f"host metrics error: {exc}")
    return lines


def main() -> int:
    try:
        alerts = fetch_alerts()
    except Exception as exc:  # noqa: BLE001
        print(f"ALERT_FETCH_FAILED {exc}")
        return 0

    firing = [alert for alert in alerts if alert.get("state") == "firing"]
    if not firing:
        print("NO_ALERTS")
        return 0

    firing.sort(key=lambda alert: alert.get("activeAt", ""))
    firing = firing[:MAX_ALERTS]
    signature = ";".join(sorted({alert_signature(alert) for alert in firing}))

    state: dict = {}
    try:
        state = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        state = {}

    now = time.time()
    last_at = float(state.get("last_notified_at") or 0)
    if state.get("last_signature") == signature and now - last_at < COOLDOWN_MINUTES * 60:
        print(f"COOLDOWN {signature}")
        return 0

    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    print(f"FIRING ALERTS: {len(firing)} at {stamp}")
    for line in host_snapshot():
        print(line)

    known = list_containers()
    for alert in firing:
        labels = alert.get("labels", {})
        annotations = alert.get("annotations", {})
        print()
        print(
            "ALERT {} state={} severity={} active_since={}".format(
                labels.get("alertname"), alert.get("state"),
                labels.get("severity", "n/a"), alert.get("activeAt"),
            )
        )
        print(f"  summary: {annotations.get('summary', '')}")
        print(f"  description: {annotations.get('description', '')}")
        extra = {k: v for k, v in labels.items() if k not in ("alertname", "severity")}
        print(f"  labels: {json.dumps(extra, ensure_ascii=False)}")

        cronjob = labels.get("cronjob")
        if cronjob:
            for line in hermes_job_report(cronjob):
                print(line)

        for name in containers_for_alert(alert, known):
            for line in container_report(name):
                print(line)

    try:
        STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
        STATE_FILE.write_text(
            json.dumps({"last_signature": signature, "last_notified_at": now}),
            encoding="utf-8",
        )
    except Exception as exc:  # noqa: BLE001
        print(f"(state write failed: {exc})")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
