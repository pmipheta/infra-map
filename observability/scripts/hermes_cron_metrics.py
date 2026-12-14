#!/usr/bin/env python3
"""Export Hermes cron job state as Prometheus textfile metrics.

Reads /hermes/cron/jobs.json (mounted read-only from the host) and the
executions SQLite DB, then writes a .prom file for node-exporter's textfile
collector. Safe to run on a loop: every write is atomic.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sqlite3
import tempfile
import time
from datetime import datetime

HELP = {
    "hermes_cron_job_enabled": "1 if the cron job is enabled",
    "hermes_cron_job_paused": "1 if the cron job is paused",
    "hermes_cron_job_last_run_timestamp_seconds": "Unix time of the last run",
    "hermes_cron_job_last_success_timestamp_seconds": "Unix time of the last successful run",
    "hermes_cron_job_next_run_timestamp_seconds": "Unix time of the next scheduled run",
    "hermes_cron_job_last_ok": "1 if the last run finished with status ok",
    "hermes_cron_job_failure_streak": "Consecutive failed runs",
}

TYPES = {name: "gauge" for name in HELP}


def parse_ts(value: str | None) -> float:
    if not value:
        return 0.0
    try:
        return datetime.fromisoformat(value).timestamp()
    except (TypeError, ValueError):
        return 0.0


def last_success_by_job(executions_path: str) -> dict[str, float]:
    result: dict[str, float] = {}
    if not os.path.exists(executions_path):
        return result

    # The host mount is read-only and SQLite wants to lock the directory, so
    # work on a throwaway copy instead of the original file.
    tmpdir = tempfile.mkdtemp(prefix="hermes-cron-")
    copy_path = os.path.join(tmpdir, "executions.db")

    try:
        shutil.copy2(executions_path, copy_path)
        con = sqlite3.connect(copy_path, timeout=5)
        try:
            rows = con.execute(
                "select job_id, max(finished_at) from executions "
                "where status = 'completed' group by job_id"
            )
            for job_id, finished_at in rows:
                result[job_id] = parse_ts(finished_at)
        finally:
            con.close()
    except (OSError, sqlite3.Error) as exc:
        print(f"[hermes-cron] executions.db: {exc}", flush=True)
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    return result


def label_value(name: str) -> str:
    return name.replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ")


def collect(jobs_path: str, executions_path: str, out_path: str) -> int:
    with open(jobs_path, encoding="utf-8") as fh:
        jobs = json.load(fh).get("jobs", [])

    successes = last_success_by_job(executions_path)
    lines: list[str] = []

    for name, description in HELP.items():
        lines.append(f"# HELP {name} {description}")
        lines.append(f"# TYPE {name} {TYPES[name]}")

    for job in jobs:
        label = label_value(job.get("name") or job.get("id") or "unknown")
        labels = f'cronjob="{label}"'
        enabled = 1 if job.get("enabled") else 0
        paused = 1 if job.get("state") == "paused" else 0
        last_run = parse_ts(job.get("last_run_at"))
        last_ok = 1 if job.get("last_status") == "ok" else 0
        next_run = parse_ts(job.get("next_run_at"))
        streak = int(job.get("failure_streak") or 0)
        success = successes.get(job.get("id", ""), last_run if last_ok else 0.0)

        lines.append(f"hermes_cron_job_enabled{{{labels}}} {enabled}")
        lines.append(f"hermes_cron_job_paused{{{labels}}} {paused}")
        lines.append(f"hermes_cron_job_last_run_timestamp_seconds{{{labels}}} {last_run:.0f}")
        lines.append(
            f"hermes_cron_job_last_success_timestamp_seconds{{{labels}}} {success:.0f}"
        )
        lines.append(
            f"hermes_cron_job_next_run_timestamp_seconds{{{labels}}} {next_run:.0f}"
        )
        lines.append(f"hermes_cron_job_last_ok{{{labels}}} {last_ok}")
        lines.append(f"hermes_cron_job_failure_streak{{{labels}}} {streak}")

    directory = os.path.dirname(out_path)
    os.makedirs(directory, exist_ok=True)

    fd, tmp = tempfile.mkstemp(dir=directory, prefix=".hermes_cron.")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")
        os.chmod(tmp, 0o644)
        os.replace(tmp, out_path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)

    return len(jobs)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--jobs", default="/hermes/cron/jobs.json")
    parser.add_argument("--executions", default="/hermes/cron/executions.db")
    parser.add_argument("--out", default="/textfile/hermes_cron.prom")
    parser.add_argument("--interval", type=int, default=0, help="loop every N seconds")
    args = parser.parse_args()

    while True:
        try:
            count = collect(args.jobs, args.executions, args.out)
            print(f"[hermes-cron] wrote {count} jobs to {args.out}", flush=True)
        except Exception as exc:  # keep the loop alive
            print(f"[hermes-cron] error: {exc}", flush=True)

        if args.interval <= 0:
            return
        time.sleep(args.interval)


if __name__ == "__main__":
    main()
