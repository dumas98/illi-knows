"""Command line.

python -m extractor run [--source oneillinois] [--days 60] [--dry-run]
python -m extractor eval [--set eval]
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime
from pathlib import Path

from .feeds import FeedResult, download
from .ingest import IngestError, send
from .listing import problems, utc_now
from .lumen import Extract, LumenError, lumen_extractor
from .sources import SOURCES

ENV_FILE = Path(__file__).resolve().parent.parent / ".env"
DEFAULT_API = "http://localhost:4000"
DEFAULT_EVAL_SET = Path(__file__).resolve().parent.parent / "eval"


def load_env(path: Path = ENV_FILE) -> None:
    """Reads KEY=value lines from extractor/.env. Variables already set in the environment win."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        value = value.strip().strip("'\"")
        if value:
            os.environ.setdefault(key.strip(), value)


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m extractor", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("run", help="Read the sources and send their listings to the review queue.")
    run.add_argument(
        "--source", choices=sorted(SOURCES), action="append", help="Only these sources (repeatable). Default: all."
    )
    run.add_argument("--days", type=int, default=60, help="How many days ahead to look in the feeds. Default: 60.")
    run.add_argument(
        "--file",
        action="append",
        default=[],
        metavar="SOURCE=PATH",
        help="Read a saved feed file instead of downloading it.",
    )
    run.add_argument(
        "--dry-run", action="store_true", help="Read and filter, but send nothing (flyers stay in the inbox)."
    )
    run.add_argument("--out", type=Path, help="Also write the listings as JSON to this file.")
    ev = sub.add_parser("eval", help="Score the flyer reader against hand-checked answers.")
    ev.add_argument("--set", type=Path, default=DEFAULT_EVAL_SET, help="Folder with answers.json and the images.")
    return parser.parse_args(argv)


def make_extractor() -> Extract | None:
    """The Lumen flyer reader, or None without a key (the flyer folder then says so if it has images)."""
    try:
        return lumen_extractor()
    except LumenError:
        return None


def collect(name: str, files: dict[str, Path], now: datetime, days: int) -> list[FeedResult]:
    module = SOURCES[name]
    if getattr(module, "IS_FOLDER", False):
        return module.collect(now, make_extractor())
    data = files[name].read_bytes() if name in files else download(module.FEED_URL)
    return [module.listings(data, now, days)]


def report(name: str, result: FeedResult) -> None:
    print(f"\n{result.source['name']} ({name})")
    order = ["read", "images read", "outside the window"]
    for key in [k for k in order if k in result.stats] + sorted(k for k in result.stats if k not in order):
        print(f"  {result.stats[key]:>6}  {key}")
    print(f"  {len(result.listings):>6}  listings to send")


def process(name: str, result: FeedResult, now: datetime, api: str, key: str, dry_run: bool, everything: dict) -> bool:
    """Checks, reports and sends one source's listings. Returns True if sending failed."""
    passed = []
    for listing in result.listings:
        found = problems(listing, now)
        if found:
            print(f"  not sent: {listing.title!r}: {', '.join(found)}", file=sys.stderr)
            result.stats["failed sanity checks"] += 1
        else:
            passed.append(listing)
    result.listings = passed
    good = [listing.to_json() for listing in passed]
    report(name, result)
    everything.setdefault(name, []).append({"source": result.source, "listings": good})

    if dry_run:
        return False
    if not good:
        if result.after_send:
            result.after_send()  # images were read but held no events to send: don't pay to read them again
        return False
    try:
        summary = send(api, key, result.source, good)
    except (IngestError, OSError) as e:
        print(f"  sending to {api} failed: {e}", file=sys.stderr)
        return True
    counts = ", ".join(f"{summary.counts[k]} {k}" for k in ("created", "updated", "unchanged", "invalid"))
    print(f"  sent to {api}: {counts}")
    if summary.flags:
        print("  flags: " + ", ".join(f"{n} {f}" for f, n in summary.flags.most_common()))
    for r in summary.invalid[:10]:
        print(f"  invalid {r['externalId']}: {r.get('errors')}", file=sys.stderr)
    if result.after_send:
        print(f"  moved {result.after_send()} images to done/")
    return False


def run(args: argparse.Namespace) -> int:
    files = {}
    for spec in args.file:
        name, _, path = spec.partition("=")
        if name not in SOURCES or not path:
            print(f"--file needs SOURCE=PATH with SOURCE one of {', '.join(sorted(SOURCES))}", file=sys.stderr)
            return 2
        files[name] = Path(path)

    now = utc_now()
    api = os.environ.get("ILLI_KNOWS_API", DEFAULT_API)
    key = os.environ.get("INGEST_API_KEY", "")
    if not args.dry_run and not key:
        print("Set INGEST_API_KEY (in extractor/.env or the environment), or use --dry-run.", file=sys.stderr)
        return 2

    everything: dict = {}
    failed = False
    for name in args.source or list(SOURCES):
        try:
            results = collect(name, files, now, args.days)
        except LumenError as e:
            print(f"\n{name}: {e}", file=sys.stderr)
            failed = True
            continue
        except (OSError, ValueError) as e:
            # ValueError: the download wasn't an iCal file (an error page, a sign-in page).
            print(f"\n{name}: couldn't read the feed: {str(e)[:200]}", file=sys.stderr)
            failed = True
            continue
        for result in results:
            failed = process(name, result, now, api, key, args.dry_run, everything) or failed

    if args.out:
        args.out.write_text(json.dumps(everything, indent=2, ensure_ascii=False))
        print(f"\nWrote the listings to {args.out}")
    if args.dry_run:
        print("\nDry run: nothing was sent.")
    return 1 if failed else 0


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    load_env()
    if args.command == "eval":
        from .evaluate import evaluate

        return evaluate(args.set)
    return run(args)
