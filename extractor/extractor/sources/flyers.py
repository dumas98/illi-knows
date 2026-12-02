"""Flyer folder: Instagram screenshots and flyer photos, read by a vision model on Lumen.

    inbox/
      poster.jpg              a flyer from anywhere            → "Flyer folder" (word of mouth)
      poster.txt              optional: the caption; a first line that's a link becomes the event's link
      @acousticclub/post.png  a post from that Instagram account → Instagram, @acousticclub
      done/                   images already sent (moved here after a successful send)

Each image is read once: after the API accepts its listings, it moves to done/, so nobody pays twice.
Images the model couldn't read stay put and are tried again next run.
"""

from __future__ import annotations

import hashlib
import os
import re
import shutil
from datetime import date, datetime, timedelta
from pathlib import Path

from ..feeds import FeedResult
from ..listing import CAMPUS_TZ, Listing
from ..lumen import Extract, ExtractedEvent, LumenError

NAME = "flyers"
IS_FOLDER = True
DEFAULT_FOLDER = Path(__file__).resolve().parents[2] / "inbox"
IMAGE_TYPES = {".png", ".jpg", ".jpeg", ".webp"}
TIME = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")


def folder() -> Path:
    return Path(os.environ.get("FLYER_DIR") or DEFAULT_FOLDER)


def source_for(group: str) -> dict:
    if not group:
        return {"kind": "word_of_mouth", "name": "Flyer folder"}
    handle = group.lstrip("@").lower()
    return {"kind": "instagram", "name": f"@{handle}", "handle": handle, "url": f"https://www.instagram.com/{handle}/"}


def read_sidecar(image: Path) -> tuple[str, str | None]:
    """(caption, link) from a .txt next to the image. A first line that's a link is the post's link."""
    text_file = image.with_suffix(".txt")
    if not text_file.exists():
        return "", None
    lines = text_file.read_text(errors="replace").strip().splitlines()
    if lines and re.match(r"^https?://\S+$", lines[0].strip()):
        return "\n".join(lines[1:]).strip(), lines[0].strip()
    return "\n".join(lines).strip(), None


def to_listing(event: ExtractedEvent, external_id: str, url: str | None) -> tuple[Listing | None, str]:
    """A listing from what the model read, or None and the reason it can't be one."""
    try:
        day = date.fromisoformat(event.date)
    except ValueError:
        return None, "date unreadable"
    start_match = TIME.match(event.start_time or "")
    if not start_match:
        return None, "no start time"
    start = datetime(day.year, day.month, day.day, int(start_match[1]), int(start_match[2]), tzinfo=CAMPUS_TZ)
    end = None
    end_match = TIME.match(event.end_time or "")
    if end_match:
        end = start.replace(hour=int(end_match[1]), minute=int(end_match[2]))
        if end <= start:  # "9pm to 1am"
            end += timedelta(days=1)
    listing = Listing(
        external_id=external_id,
        title=event.title,
        category=event.category,
        starts_at=start,
        ends_at=end,
        description=event.description,
        location=event.location or None,
        host_name=event.host_name or None,
        url=url,
        free_food=event.free_food,
        is_free=event.is_free,
        price_cents=event.price_cents,
        date_from_image=True,  # always: the model can't be trusted to say when it guessed the year
        maybe_not_event=event.maybe_not_event,
    )
    return listing, ""


def collect(now: datetime, extract: Extract | None, root: Path | None = None) -> list[FeedResult]:
    """One result per account folder (the API takes one source per request). Calls the model once per image."""
    root = root or folder()
    if not root.is_dir():
        return []
    groups: dict[str, list[Path]] = {}
    for path in sorted(root.rglob("*")):
        rel = path.relative_to(root)
        if not path.is_file() or rel.parts[0] == "done" or len(rel.parts) > 2:
            continue
        if path.suffix.lower() in IMAGE_TYPES:
            groups.setdefault(rel.parts[0] if len(rel.parts) == 2 else "", []).append(path)
    if not groups:
        return []
    if extract is None:
        raise LumenError("Set LUMEN_API_KEY (in extractor/.env) to read flyers.", stop=True)

    today = now.astimezone(CAMPUS_TZ).date()
    results = []
    stop = False
    for group, images in groups.items():
        result = FeedResult(source=source_for(group))
        done: list[Path] = []
        for image in images:
            result.stats["images read"] += 1
            data = image.read_bytes()
            caption, url = read_sidecar(image)
            try:
                found = extract(data, caption, today)
            except LumenError as e:
                result.stats["images the model couldn't read (kept for next run)"] += 1
                print(f"  {image.name}: {e}")
                if e.stop:  # out of coins, bad key: the other images would fail the same way
                    stop = True
                    break
                continue
            digest = hashlib.sha256(data).hexdigest()[:16]
            result.stats["events found"] += len(found.events)
            if not found.events:
                result.stats["images with no event"] += 1
            for i, event in enumerate(found.events, start=1):
                listing, reason = to_listing(event, f"flyer-{digest}#{i}", url)
                if listing is None:
                    result.stats[f"skipped: {reason}"] += 1
                    continue
                if (listing.ends_at or listing.starts_at + timedelta(hours=2)) < now:
                    result.stats["skipped: already over"] += 1
                    continue
                result.stats["free food"] += listing.free_food
                result.listings.append(listing)
            done.append(image)
        result.after_send = _mover(root, done)
        results.append(result)
        if stop:
            break
    return results


def _mover(root: Path, images: list[Path]):
    """Moves read images (and their captions) into done/, keeping the account folder."""

    def move() -> int:
        for image in images:
            target = root / "done" / image.relative_to(root)
            target.parent.mkdir(parents=True, exist_ok=True)
            for path in (image, image.with_suffix(".txt")):
                if path.exists():
                    shutil.move(str(path), str(target.with_suffix(path.suffix)))
        return len(images)

    return move
