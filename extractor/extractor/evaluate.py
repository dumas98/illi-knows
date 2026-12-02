"""Scores the flyer reader against hand-checked answers: python -m extractor eval.

The set is a folder with images and an answers.json (see eval/README.md):

    [{"image": "jazz-night.png", "caption": "", "today": "2026-12-01",
      "events": [{"title": "Jazz Night", "date": "2026-12-11", "start_time": "19:30", "end_time": "21:30",
                  "location": "Illini Union 314A", "category": "Music", "is_free": true, "free_food": false}]}]

Each run costs Lumen coins (about 0.0006 per image), so the set stays small (aim for 20 flyers).
"""

from __future__ import annotations

import json
import re
import sys
from datetime import date
from pathlib import Path

from .lumen import ExtractedEvent, LumenError, lumen_extractor

FIELDS = ("title", "date", "start_time", "end_time", "location", "category", "is_free", "free_food")


def words(text: str | None) -> set[str]:
    return set(re.findall(r"[a-z0-9]+", (text or "").lower()))


def same(field: str, want, got) -> bool:
    """Exact for dates, times, categories and yes/no; loose for titles and places (word overlap)."""
    if field in ("title", "location"):
        if not want:
            return not got
        w, g = words(want), words(got)
        return bool(w) and len(w & g) / len(w) >= 0.6
    return want == got


def score(expected: list[dict], found: list[ExtractedEvent]) -> tuple[dict[str, list[bool]], list[ExtractedEvent]]:
    """Per-field hits for each expected event, matched by date and start time, then by title."""
    hits: dict[str, list[bool]] = {f: [] for f in FIELDS}
    left = list(found)
    for want in expected:
        match = next((g for g in left if g.date == want.get("date") and g.start_time == want.get("start_time")), None)
        match = match or next((g for g in left if same("title", want.get("title"), g.title)), None)
        if match:
            left.remove(match)
        for f in FIELDS:
            if f in want:
                hits[f].append(bool(match) and same(f, want[f], getattr(match, f)))
    return hits, left


def evaluate(folder: Path) -> int:
    answers_file = folder / "answers.json"
    if not answers_file.exists():
        print(f"No {answers_file}. See extractor/eval/README.md for the format.", file=sys.stderr)
        return 2
    cases = json.loads(answers_file.read_text())
    try:
        extract = lumen_extractor()
    except LumenError as e:
        print(e, file=sys.stderr)
        return 2

    totals: dict[str, list[bool]] = {f: [] for f in FIELDS}
    extra = flagged = 0
    for case in cases:
        image = folder / case["image"]
        today = date.fromisoformat(case.get("today", date.today().isoformat()))
        try:
            got = extract(image.read_bytes(), case.get("caption", ""), today).events
        except (LumenError, OSError) as e:
            print(f"  {case['image']}: {e}")
            got = []
        hits, unexpected = score(case.get("events", []), got)
        extra += len(unexpected)
        flagged += sum(g.maybe_not_event for g in unexpected)
        misses = [f for f in FIELDS for ok in hits[f] if not ok]
        print(
            f"  {case['image']}: {len(got)} found, {len(case.get('events', []))} expected"
            + (f"; wrong: {', '.join(misses)}" if misses else "")
        )
        for f in FIELDS:
            totals[f] += hits[f]

    print("\nField          right")
    for f in FIELDS:
        if totals[f]:
            print(f"  {f:<12} {sum(totals[f]):>3}/{len(totals[f]):<3} {100 * sum(totals[f]) // len(totals[f]):>3}%")
    # Extra events flagged "may not be an event" are fine: the review queue holds them for a person.
    print(f"  events found that weren't expected: {extra} ({flagged} flagged 'may not be an event')")
    return 0
