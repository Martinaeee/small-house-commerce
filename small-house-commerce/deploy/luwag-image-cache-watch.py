#!/usr/bin/env python3
"""Hourly snapshot of the Next image-optimizer cache and its access-log health.

Written for the 24-72h observation window after capping the optimizer's disk
cache (`images.maximumDiskCacheSize`, 200MB) and adding the startup warm-up:

  - cache volume size (entries / MB) — confirms the cap holds and evictions work
  - /_next/image HIT vs MISS and the "real" hit rate (warm-up traffic excluded)
  - 499s, 5xx and >=3s responses on /_next/image
  - Meta webindexer (link previews) image fetches and their statuses
  - the frontend container's start time, to line deploys up with the numbers

Read-only. Prints one JSON line per run; append it to a log file from cron
(see deploy/luwag-image-cache-watch.cron).

Usage:
    luwag-image-cache-watch.py                # trailing 3600s window
    luwag-image-cache-watch.py --window 7200
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone

DEFAULT_CACHE_DIR = "/var/lib/docker/volumes/small-house-prod_next_image_cache/_data"
DEFAULT_LOG = "/var/lib/docker/volumes/small-house-prod_prod_caddy_data/_data/access.log"
FRONTEND_CONTAINER = "small-house-prod-frontend-1"
TZ = timezone(timedelta(hours=8))  # Asia/Manila


def iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, TZ).isoformat(timespec="seconds")


def header(headers: dict, name: str) -> str:
    for key, value in (headers or {}).items():
        if key.lower() == name.lower():
            if isinstance(value, list):
                return value[0] if value else ""
            return str(value)
    return ""


def cache_stats(cache_dir: str) -> dict:
    entries = 0
    total = 0
    try:
        with os.scandir(cache_dir) as it:
            for entry in it:
                if not entry.is_dir(follow_symlinks=False):
                    continue
                try:
                    with os.scandir(entry.path) as files:
                        for item in files:
                            if item.is_file(follow_symlinks=False):
                                entries += 1
                                total += item.stat().st_size
                                break
                except OSError:
                    continue
    except OSError:
        pass
    return {"entries": entries, "bytes": total, "mb": round(total / 1048576, 1)}


def entries_since(path: str, since: float):
    """Yield Caddy access-log entries with ts >= since, reading from the end.

    The log is append-only and chronological, so walking backwards lets an
    hourly run stop as soon as it reaches entries older than the window.
    """
    try:
        handle = open(path, "rb")
    except OSError:
        return
    with handle:
        handle.seek(0, os.SEEK_END)
        pos = handle.tell()
        chunk = 1 << 20
        tail_partial = b""
        while pos > 0:
            read = min(chunk, pos)
            pos -= read
            handle.seek(pos)
            data = handle.read(read) + tail_partial
            lines = data.split(b"\n")
            tail_partial = lines[0]
            candidates = lines[1:]
            if pos == 0:
                candidates = lines  # the first line is complete now
            for raw in reversed(candidates):
                raw = raw.strip()
                if not raw:
                    continue
                try:
                    entry = json.loads(raw)
                except ValueError:
                    continue
                ts = float(entry.get("ts") or 0)
                if ts and ts < since:
                    return
                yield entry


def summarize(path: str, since: float, until: float) -> tuple[dict, dict]:
    image = {
        "total": 0,
        "hit": 0,
        "miss": 0,
        "warmup": 0,
        "realTotal": 0,
        "realHit": 0,
        "realMiss": 0,
        "status499": 0,
        "status5xx": 0,
        "slow3s": 0,
        "maxMs": 0,
    }
    meta = {"requests": 0, "images": 0, "images200": 0, "images499": 0, "images5xx": 0, "slow3s": 0}
    for entry in entries_since(path, since):
        ts = float(entry.get("ts") or 0)
        if ts > until:
            continue
        request = entry.get("request") or {}
        uri = request.get("uri") or ""
        status = int(entry.get("status") or 0)
        duration = float(entry.get("duration") or 0)
        ua = header(request.get("headers") or {}, "user-agent").lower()
        is_meta = "meta-webindexer" in ua
        if is_meta:
            meta["requests"] += 1
        if "/_next/image" not in uri:
            continue
        warmup = "python-urllib" in ua
        cache = header(entry.get("resp_headers") or {}, "x-nextjs-cache").upper()
        hit = cache == "HIT"
        image["total"] += 1
        if warmup:
            image["warmup"] += 1
        if hit:
            image["hit"] += 1
        else:
            image["miss"] += 1
        if not warmup:
            image["realTotal"] += 1
            if hit:
                image["realHit"] += 1
            else:
                image["realMiss"] += 1
        if status == 499:
            image["status499"] += 1
        elif status >= 500:
            image["status5xx"] += 1
        if duration >= 3:
            image["slow3s"] += 1
        image["maxMs"] = max(image["maxMs"], int(duration * 1000))
        if is_meta:
            meta["images"] += 1
            if status == 200:
                meta["images200"] += 1
            elif status == 499:
                meta["images499"] += 1
            elif status >= 500:
                meta["images5xx"] += 1
            if duration >= 3:
                meta["slow3s"] += 1

    def rate(hits: int, total: int) -> float | None:
        return round(hits / total * 100, 1) if total else None

    image["hitRate"] = rate(image["hit"], image["total"])
    image["realHitRate"] = rate(image["realHit"], image["realTotal"])
    return image, meta


def container_state() -> dict:
    try:
        out = subprocess.run(
            ["docker", "inspect", "-f", "{{.State.StartedAt}} {{.RestartCount}}", FRONTEND_CONTAINER],
            capture_output=True,
            text=True,
            timeout=10,
        ).stdout.strip()
    except Exception:  # noqa: BLE001 - observation must never fail hard
        return {}
    if not out:
        return {}
    parts = out.split()
    state = {"startedAt": parts[0] if parts else None}
    if len(parts) > 1 and parts[1].isdigit():
        state["restarts"] = int(parts[1])
    return state


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--window", type=int, default=3600, help="trailing window in seconds")
    parser.add_argument("--log", default=os.environ.get("ACCESS_LOG", DEFAULT_LOG))
    parser.add_argument("--cache-dir", default=os.environ.get("IMAGE_CACHE_DIR", DEFAULT_CACHE_DIR))
    parser.add_argument("--now", type=float, default=None, help="override current epoch (testing)")
    args = parser.parse_args()

    until = args.now if args.now is not None else time.time()
    since = until - args.window
    image, meta = summarize(args.log, since, until)
    snapshot = {
        "at": iso(until),
        "window": {"from": iso(since), "to": iso(until), "seconds": args.window},
        "cache": cache_stats(args.cache_dir),
        "image": image,
        "meta": meta,
        "container": container_state(),
    }
    print(json.dumps(snapshot, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
