#!/usr/bin/env python3
"""Guardrailed auto-heal for allowlisted containers.

Two phases:
  1. A firing availability alert maps to an allowlisted container that is
     stopped or unhealthy -> announce a pending action (2 minute delay) and
     record it in the audit log.
  2. On the next run, if the container is still unhealthy and the action was
     not cancelled, execute `docker start` (exited) or `docker restart`
     (running but unhealthy), then record pre/post state and a rollback
     command.

Safety:
  * allowlist only (never databases, proxies or monitoring)
  * per-container cooldown and a global hourly limit
  * skip containers that started/restarted in the last 3 minutes (deploy)
  * kill switch file and a cancel file
  * read-only diagnosis remains in the separate on-call job
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

PROMETHEUS_URL = os.environ.get("AUTOHEAL_PROMETHEUS_URL", "http://100.79.85.72:19090").rstrip("/")
STATE_DIR = Path(os.environ.get("AUTOHEAL_STATE_DIR", "/root/.hermes/state"))
STATE_FILE = STATE_DIR / "docker_autorestart.json"
AUDIT_FILE = STATE_DIR / "docker_autorestart.jsonl"
CANCEL_FILE = Path(os.environ.get("AUTOHEAL_CANCEL_FILE", "/root/.hermes/docker-autorestart.cancel"))
DISABLED_FILE = Path(os.environ.get("AUTOHEAL_DISABLED_FILE", "/root/.hermes/docker-autorestart.disabled"))

ALLOWLIST = {"shorten-app-1", "infra-map-app-1", "market-report"}
HEAL_ALERTS = {"TargetDown", "ProbeFailing"}
DELAY_SECONDS = 90
PER_CONTAINER_COOLDOWN = 30 * 60
GLOBAL_LIMIT_PER_HOUR = 3
SKIP_IF_STARTED_WITHIN = 3 * 60

JOB_TO_CONTAINER = {"infra-map": "infra-map-app-1", "shorten": "shorten-app-1"}
PROBE_TARGETS = (
    ("infra.", "infra-map-app-1"),
    ("shorten.", "shorten-app-1"),
)


# ---------------------------------------------------------------- utilities
def run(cmd: list[str], timeout: int = 30) -> tuple[int, str]:
    try:
        result = subprocess.run(
            cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout
        )
        return result.returncode, result.stdout.strip()
    except Exception as exc:  # noqa: BLE001
        return 1, f"(error: {exc})"


def docker(*args: str, timeout: int = 30) -> tuple[int, str]:
    return run(["docker", *args], timeout=timeout)


def fetch_alerts() -> list[dict]:
    mock = os.environ.get("AUTOHEAL_MOCK_ALERTS")
    if mock:
        payload = json.loads(Path(mock).read_text(encoding="utf-8"))
        return payload.get("data", payload).get("alerts", [])
    request = urllib.request.Request(
        f"{PROMETHEUS_URL}/api/v1/alerts", headers={"User-Agent": "docker-autorestart/1.0"}
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        payload = json.loads(response.read().decode("utf-8"))
    return payload.get("data", {}).get("alerts", [])


def list_containers() -> list[str]:
    _, output = docker("ps", "-a", "--format", "{{.Names}}")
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

    return found


def inspect(name: str) -> dict | None:
    code, output = docker("inspect", name)
    if code != 0:
        return None
    try:
        return json.loads(output)[0]
    except Exception:  # noqa: BLE001
        return None


def state_of(info: dict) -> tuple[str, str, int, bool]:
    state = info.get("State", {}) or {}
    health = (state.get("Health") or {}).get("Status", "n/a")
    return (
        state.get("Status", "unknown"),
        health,
        int(info.get("RestartCount") or 0),
        bool(state.get("OOMKilled")),
    )


def needs_heal(info: dict) -> bool:
    status, health, _, _ = state_of(info)
    if status in ("restarting", "created", "paused", "removing"):
        return False
    if status == "running":
        return health == "unhealthy"
    return status in ("exited", "dead")


def started_within(info: dict, seconds: int) -> bool:
    started = (info.get("State") or {}).get("StartedAt")
    if not started:
        return False
    try:
        moment = datetime.fromisoformat(started.replace("Z", "+00:00"))
    except ValueError:
        return False
    return (datetime.now(timezone.utc) - moment).total_seconds() < seconds


def tail_log(name: str, lines: int = 3) -> str:
    _, output = docker("logs", "--tail", str(lines), name, timeout=10)
    rows = [row for row in output.splitlines() if row.strip()]
    return rows[-1][:160] if rows else "(no logs)"


# ---------------------------------------------------------------- state i/o
def load_state() -> dict:
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return {}


def save_state(state: dict) -> None:
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, STATE_FILE)


def audit(entry: dict) -> None:
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    entry = {"at": datetime.now(timezone.utc).isoformat(), **entry}
    with AUDIT_FILE.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(entry, ensure_ascii=False) + "\n")


# ---------------------------------------------------------------- decisions
def rate_limited(name: str, state: dict, now: float) -> bool:
    history = state.get("history", {}).get(name, [])
    if history and now - float(history[-1]) < PER_CONTAINER_COOLDOWN:
        return True

    executed = [
        moment
        for moments in state.get("history", {}).values()
        for moment in moments
        if now - float(moment) < 3600
    ]
    return len(executed) >= GLOBAL_LIMIT_PER_HOUR


def plan(name: str, info: dict, alert: dict) -> dict:
    labels = alert.get("labels", {})
    annotations = alert.get("annotations", {})
    status, health, restarts, oom = state_of(info)
    return {
        "container": name,
        "action": "restart" if status == "running" else "start",
        "alert": labels.get("alertname"),
        "severity": labels.get("severity", "n/a"),
        "reason": annotations.get("summary", ""),
        "created_at": time.time(),
        "execute_after": time.time() + DELAY_SECONDS,
        "pre": {
            "status": status,
            "health": health,
            "restarts": restarts,
            "oom_killed": oom,
            "image": (info.get("Config") or {}).get("Image"),
        },
    }


def plan_message(pending: dict) -> str:
    pre = pending["pre"]
    return (
        f"⚠️ Auto-heal: จะ {pending['action']} {pending['container']} ในอีกประมาณ 2 นาที\n"
        f"เหตุผล: {pending['alert']} ({pending['severity']}) — {pending['reason']}\n"
        f"สถานะก่อน: {pre['status']} · health {pre['health']} · restarts {pre['restarts']}\n"
        f"ยกเลิก: สร้างไฟล์ {CANCEL_FILE}\n"
        "(ถ้าไม่ยกเลิก ระบบจะดำเนินการและรายงานผล)"
    )


def execute(pending: dict) -> str:
    name = pending["container"]
    info = inspect(name)
    if info is None:
        return f"⚠️ Auto-heal: ไม่พบ container {name} — ยกเลิก"

    action = "restart" if state_of(info)[0] == "running" else "start"
    code, output = docker(action, name, timeout=90)
    time.sleep(8)

    post_info = inspect(name) or {}
    status, health, restarts, oom = state_of(post_info)
    healthy = status == "running" and health in ("healthy", "starting", "n/a")
    rollback = f"docker stop {name}" if action == "start" else None

    result = {
        "container": name,
        "action": action,
        "exit_code": code,
        "output": output[-300:],
        "pre": pending["pre"],
        "post": {"status": status, "health": health, "restarts": restarts, "oom_killed": oom},
        "rollback": rollback,
        "ok": bool(code == 0 and healthy),
    }
    audit({"event": "executed", **result})

    state = load_state()
    state.pop("pending", None)
    state.setdefault("history", {}).setdefault(name, []).append(time.time())
    state["last_action"] = result
    save_state(state)

    if code != 0:
        return (
            f"⚠️ Auto-heal ล้มเหลว: {action} {name} (exit {code})\n"
            f"ผลลัพธ์: {output[-200:]}\nต้องตรวจด้วยคน: docker logs --tail 100 {name}"
        )

    if not healthy:
        return (
            f"⚠️ Auto-heal: {action} {name} แล้วแต่ยังไม่ปกติ\n"
            f"สถานะ: {status} · health {health}\n"
            f"หยุดพยายามซ้ำ 30 นาที — ต้องตรวจด้วยคน: docker logs --tail 100 {name}"
        )

    lines = [
        f"♻️ Auto-heal: {action} {name} สำเร็จ",
        f"สถานะก่อน: {pending['pre']['status']} (exit 0 · health {pending['pre']['health']})",
        f"สถานะหลัง: {status} (health {health})",
    ]
    if rollback:
        lines.append(f"ย้อนกลับ: {rollback}")
    lines.append("บันทึก: " + str(AUDIT_FILE))
    return "\n".join(lines)


def main() -> int:
    if DISABLED_FILE.exists():
        return 0

    state = load_state()

    if CANCEL_FILE.exists():
        try:
            CANCEL_FILE.unlink()
        except OSError:
            pass
        pending = state.pop("pending", None)
        if pending:
            save_state(state)
            audit({"event": "cancelled", "container": pending["container"]})
            print(f"ยกเลิก auto-heal: {pending['container']} (ตามคำสั่งผู้ใช้)")
        return 0

    pending = state.get("pending")
    if pending:
        if time.time() < float(pending.get("execute_after", 0)):
            return 0
        info = inspect(pending["container"])
        if info is None or not needs_heal(info):
            state.pop("pending", None)
            save_state(state)
            audit({"event": "skipped_recovered", "container": pending["container"]})
            print(f"ยกเลิก auto-heal: {pending['container']} กลับมาทำงานปกติแล้ว")
            return 0
        print(execute(pending))
        return 0

    try:
        alerts = fetch_alerts()
    except Exception:  # noqa: BLE001
        return 0

    known = list_containers()
    now = time.time()

    for alert in alerts:
        if alert.get("state") != "firing":
            continue
        if alert.get("labels", {}).get("alertname") not in HEAL_ALERTS:
            continue

        for name in containers_for_alert(alert, known):
            if name not in ALLOWLIST:
                continue
            info = inspect(name)
            if info is None or not needs_heal(info):
                continue
            if started_within(info, SKIP_IF_STARTED_WITHIN):
                continue
            if rate_limited(name, state, now):
                continue

            pending = plan(name, info, alert)
            state["pending"] = pending
            save_state(state)
            audit({"event": "planned", **pending})
            print(plan_message(pending))
            return 0

    return 0


if __name__ == "__main__":
    sys.exit(main())
