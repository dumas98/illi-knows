"""The listing format the API accepts (docs/ingestion-contract.md), plus the checks the code enforces."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

CAMPUS_TZ = ZoneInfo("America/Chicago")

# Must match CATEGORIES in shared/src/constants.ts.
CATEGORIES = ("Music", "Arts", "Sports", "Career", "Talks", "Workshops", "Social", "Culture", "Faith", "Service")

# Field limits from the ingest endpoint.
MAX_TITLE = 120
MAX_DESCRIPTION = 5000
MAX_LOCATION = 200
MAX_HOST = 100
MAX_URL = 500
MAX_EXTERNAL_ID = 200


@dataclass
class Listing:
    external_id: str
    title: str
    category: str
    starts_at: datetime
    ends_at: datetime | None = None
    description: str = ""
    location: str | None = None
    host_name: str | None = None
    url: str | None = None
    free_food: bool = False
    # The source shows the location only to signed-in people; the API links to `url` instead.
    location_at_source: bool = False
    # None: the source doesn't say (the API then treats it as free).
    is_free: bool | None = None
    price_cents: int | None = None
    # Read from an image: a reviewer double-checks the date.
    date_from_image: bool = False
    maybe_not_event: bool = False

    def to_json(self) -> dict[str, Any]:
        """The listing as the API expects it, with text cut to the API's limits."""
        out: dict[str, Any] = {
            "externalId": self.external_id[:MAX_EXTERNAL_ID],
            "title": clip(self.title, MAX_TITLE),
            "category": self.category,
            "startsAt": iso(self.starts_at),
        }
        if self.ends_at and self.ends_at > self.starts_at:
            out["endsAt"] = iso(self.ends_at)
        if self.description:
            out["description"] = clip(self.description, MAX_DESCRIPTION, multiline=True)
        if self.location:
            out["location"] = clip(self.location, MAX_LOCATION)
        if self.host_name:
            out["hostName"] = clip(self.host_name, MAX_HOST)
        if self.url and re.match(r"^https?://", self.url) and len(self.url) <= MAX_URL:
            out["url"] = self.url
        if self.free_food:
            out["freeFood"] = True
        if self.location_at_source and "url" in out and "location" not in out:
            out["locationAtSource"] = True
        if self.is_free is not None:
            out["price"] = (
                {"isFree": True}
                if self.is_free or not self.price_cents
                else {"isFree": False, "amountCents": self.price_cents}
            )
        if self.date_from_image:
            out["dateFromImage"] = True
        if self.maybe_not_event:
            out["maybeNotEvent"] = True
        return out


def problems(listing: Listing, now: datetime) -> list[str]:
    """Sanity checks before sending. Anything listed here goes to the log instead of the API."""
    found = []
    if not listing.title.strip():
        found.append("empty title")
    if listing.category not in CATEGORIES:
        found.append(f"unknown category {listing.category!r}")
    if listing.starts_at.tzinfo is None:
        found.append("start time has no time zone")
    elif listing.starts_at > now + timedelta(days=366):
        found.append("starts more than a year from now")
    if not listing.external_id:
        found.append("no external id")
    return found


def clip(text: str, limit: int, multiline: bool = False) -> str:
    """Collapses whitespace (keeping paragraph breaks when multiline) and cuts to the limit on a word boundary."""
    if multiline:
        text = "\n\n".join(" ".join(p.split()) for p in re.split(r"\n\s*\n", text) if p.strip())
    else:
        text = " ".join(text.split())
    if len(text) <= limit:
        return text
    cut = text[: limit - 1].rsplit(" ", 1)[0]
    return cut.rstrip(" ,.;:-") + "…"


def iso(value: datetime) -> str:
    """ISO 8601 in campus time, with its offset (-06:00 in winter, -05:00 in summer)."""
    return value.astimezone(CAMPUS_TZ).isoformat()


def as_campus_time(value: datetime | date) -> datetime | None:
    """A feed time as an aware datetime. Times without a zone are campus time; all-day dates return None."""
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=CAMPUS_TZ)
    return value


def utc_now() -> datetime:
    return datetime.now(timezone.utc)
