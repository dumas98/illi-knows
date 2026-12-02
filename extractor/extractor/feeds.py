"""Shared helpers for iCal feeds: downloading, reading events, and the result each feed returns."""

from __future__ import annotations

import urllib.request
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Callable

from icalendar import Calendar

from .listing import Listing

USER_AGENT = "illi-knows-extractor/0.1 (campus events class project)"


@dataclass
class FeedResult:
    """What one feed produced: listings to send, plus counts for the log."""

    source: dict[str, Any]
    listings: list[Listing] = field(default_factory=list)
    stats: Counter = field(default_factory=Counter)
    # Runs after the API accepted the listings (the flyer folder moves its images to done/).
    after_send: Callable[[], int] | None = None


def download(url: str, timeout: int = 60) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 (fixed https feed URLs)
        return response.read()


def read_events(data: bytes) -> list[Any]:
    return list(Calendar.from_ical(data).walk("VEVENT"))


def text(event: Any, key: str) -> str:
    value = event.get(key)
    return str(value).strip() if value is not None else ""


def categories(event: Any) -> list[str]:
    value = event.get("CATEGORIES")
    if value is None:
        return []
    values = value if isinstance(value, list) else [value]
    return [str(c).strip() for v in values for c in v.cats if str(c).strip()]


def in_window(start: datetime, now: datetime, days: int) -> bool:
    return now <= start < now + timedelta(days=days)
