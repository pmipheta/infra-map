#!/usr/bin/env python3
"""Inspect and undo the latest auto-heal action.

Usage:
  python3 docker_autorestart_rollback.py            # list recent actions
  python3 docker_autorestart_rollback.py --confirm  # undo the latest action

Only `docker stop <allowlisted container>` is ever executed, and only for
actions that actually started a stopped container.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

AUDIT_FILE = Path(os.environ.get("AUTOHEAL_AUDIT_FILE", "/root/.hermes/state/docker_autorestart.jsonl"))
ALLOWLIST = {"shorten-app-1", "infra-map-app-1", "market-report"}


def load_entries() -> list[dict]:
    if not AUDIT_FILE.exists():
        return []
    entries = []
    for line in AUDIT_FILE.read_text(encoding="utf-8").splitlines():
        try:
            entries.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return entries


def main() -> int:
    parser = argparse.ArgumentParser(description="List or undo auto-heal actions")
    parser.add_argument("--confirm", action="store_true", help="undo the latest rollbackable action")
    parser.add_argument("--limit", type=int, default=5)
    args = parser.parse_args()

    executed = [e for e in load_entries() if e.get("event") == "executed"]
    rollbackable = [e for e in executed if e.get("rollback")]

    if not args.confirm:
        if not executed:
            print("no auto-heal actions recorded")
            return 0
        print(f"last {min(args.limit, len(executed))} auto-heal actions:")
        for entry in executed[-args.limit:]:
            print(
                f"  {entry.get('at')}  {entry.get('action')} {entry.get('container')}  "
                f"ok={entry.get('ok')}  rollback={entry.get('rollback') or '-'}"
            )
        return 0

    if not rollbackable:
        print("nothing to roll back")
        return 0

    last = rollbackable[-1]
    name = last.get("container")
    if name not in ALLOWLIST:
        print(f"refusing to roll back non-allowlisted container: {name}")
        return 1

    completed = subprocess.run(
        ["docker", "stop", name], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=90
    )
    ok = completed.returncode == 0
    record = {
        "at": datetime.now(timezone.utc).isoformat(),
        "event": "rolled_back",
        "container": name,
        "ok": ok,
        "output": completed.stdout.strip()[-200:],
    }
    with AUDIT_FILE.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(record, ensure_ascii=False) + "\n")

    if ok:
        print(f"rolled back: stopped {name} (undo of {last.get('action')} at {last.get('at')})")
    else:
        print(f"rollback failed for {name}: {completed.stdout.strip()[-200:]}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
