"""OneIllinois: public iCal feed of student-organization events (CampusGroups).

Locations are hidden for most events ("Sign in to download the location"). Clubs chose that, so the
extractor never signs in to get them: those listings go out without a location, with the event's link.
"""

from __future__ import annotations

import re
from datetime import datetime

from .. import categories as cats
from ..feeds import FeedResult, categories, in_window, read_events, text
from ..listing import Listing, as_campus_time

NAME = "oneillinois"
FEED_URL = "https://one.illinois.edu/ical/urbanachampaign/ical_urbanachampaign.ics"
SOURCE = {"kind": "event_board", "name": "OneIllinois", "url": "https://one.illinois.edu/events"}

SKIP_CATEGORIES = {"Meeting", "Training"}
SKIP_TITLE = re.compile(
    r"meetings?\b|\bpractices?\b|\brehearsals?\b|\bexec\b|\be-?board\b|office hours|\bgbm\b|general body"
    r"|\bcommittee\b|\btry-?outs?\b|\badvising\b|\bweekly\b|\(copy\)|^\W*(cancell?ed|postponed)\b",
    re.I,
)
HIDDEN_LOCATION = re.compile(r"sign in to (download|see|view) the location", re.I)
NO_LOCATION = {"", "-", "tbd", "tba", "n/a"}
ADMIN_ADDRESS = re.compile(r",?\s*OneIllinois Administration,.*$", re.I | re.S)
DETAILS_FOOTER = re.compile(r"\s*-{3,}\s*Event Details:.*$", re.I | re.S)


def location(raw: str) -> str | None:
    """The event's location, or None when it's hidden or empty. Drops the office address OneIllinois appends."""
    if HIDDEN_LOCATION.search(raw):
        return None
    cleaned = ADMIN_ADDRESS.sub("", raw).strip(" ,")
    return None if cleaned.lower() in NO_LOCATION else cleaned


def listings(data: bytes, now: datetime, days: int = 14) -> FeedResult:
    result = FeedResult(source=dict(SOURCE))
    stats = result.stats
    for event in read_events(data):
        stats["read"] += 1
        start = as_campus_time(event.get("DTSTART").dt)
        if start is None or not in_window(start, now, days):
            stats["outside the window"] += 1
            continue
        title = text(event, "SUMMARY")
        feed_categories = categories(event)
        if SKIP_CATEGORIES.intersection(feed_categories):
            stats["skipped: meeting or training category"] += 1
            continue
        if SKIP_TITLE.search(title):
            stats["skipped: internal-looking title"] += 1
            continue

        description = DETAILS_FOOTER.sub("", text(event, "DESCRIPTION"))
        category = cats.from_oneillinois(feed_categories)
        stats["category from table" if category else "category from title words"] += 1
        raw_location = text(event, "LOCATION")
        place = location(raw_location)
        if place is None:
            stats["location hidden or missing"] += 1
        organizer = event.get("ORGANIZER")
        end = event.get("DTEND")
        listing = Listing(
            external_id=text(event, "UID"),
            title=title,
            category=category or cats.from_title(title, description),
            starts_at=start,
            ends_at=as_campus_time(end.dt) if end is not None else None,
            description=description,
            location=place,
            host_name=organizer.params.get("CN") if organizer is not None else None,
            url=text(event, "URL") or None,
            free_food=cats.has_free_food(title, description),
            location_at_source=bool(HIDDEN_LOCATION.search(raw_location)),
        )
        stats["free food"] += listing.free_food
        result.listings.append(listing)
    return result
