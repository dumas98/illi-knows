"""The university's master calendar (calendars.illinois.edu), "General Events": public iCal feed.

Other calendars.illinois.edu calendars use the same format; see grainger_seminars.py.

Times have no zone in this feed and are campus time. The ORGANIZER field is a staff member's email
address, so it is never sent; the API uses the source name as the host instead.
"""

from __future__ import annotations

import re
from datetime import datetime

from .. import categories as cats
from ..feeds import FeedResult, categories, in_window, read_events, text
from ..listing import Listing, as_campus_time

NAME = "campus"
FEED_URL = "https://calendars.illinois.edu/icalGmail/7.ics?hourOffset=0&timeZone=America%2FChicago"
SOURCE = {"kind": "event_board", "name": "Illinois campus calendar", "url": "https://calendars.illinois.edu/list/7"}

# Exhibitions repeat daily for weeks; meetings and webinars aren't events to go to.
SKIP_CATEGORIES = {"Exhibition", "Meeting", "Webinar"}
# Not student events: office hours, deadlines, closures, term dates, staff-only sessions, cancellations.
SKIP_TITLE = re.compile(
    r"office hours|\bdeadline\b|\bclosed\b|\bno classes\b|\b(exams?|classes|instruction) (begin|end)s?\b"
    r"|\bstaff/faculty\b|\bfaculty/staff\b|\bfor (faculty|staff|instructors)\b|\bcanvas courses?\b"
    r"|^\W*(cancell?ed|postponed)\b",
    re.I,
)
# Away games: "Illini Women's Basketball at Wisconsin", or a location in another city ("Madison, Wis.").
AWAY_TITLE = re.compile(r"\bIllini\b.*\sat\s", re.I)
OTHER_CITY = re.compile(
    r"\b(?!Champaign\b|Urbana\b|Savoy\b)[A-Z][a-z]+(?: [A-Z][a-z]+)?,?\s+"
    r"(Ill\.|Ind\.|Iowa|Mich\.|Minn\.|Wis\.|Neb\.|Ohio|Texas|Calif\.|Md\.|N\.J\.|Pa\.|Ore\.|Wash\.|[A-Z]{2}\b)"
)
NO_LOCATION = {"", "-", "none", "tbd", "tba", "n/a", "online", "virtual"}


def location(raw: str) -> str | None:
    """'Main Library Room 346 — 1408 W. Gregory Dr, Urbana' → 'Main Library Room 346'. Street addresses
    don't help the API match a campus building, and the name before the dash does."""
    name = re.split(r"\s+[—–]\s+", raw, maxsplit=1)[0].strip(" ,")
    return None if name.lower() in NO_LOCATION else name


def listings(
    data: bytes, now: datetime, days: int = 14, source: dict | None = None, skip_title: re.Pattern[str] | None = None
) -> FeedResult:
    """Listings from a calendars.illinois.edu feed. `source` and `skip_title` let other calendars reuse this."""
    result = FeedResult(source=dict(source or SOURCE))
    stats = result.stats
    for event in read_events(data):
        stats["read"] += 1
        start = as_campus_time(event.get("DTSTART").dt)
        if start is None:
            stats["skipped: all-day (no start time)"] += 1
            continue
        if not in_window(start, now, days):
            stats["outside the window"] += 1
            continue
        title = text(event, "SUMMARY")
        feed_categories = categories(event)
        if SKIP_CATEGORIES.intersection(feed_categories):
            stats["skipped: exhibition, meeting or webinar"] += 1
            continue
        if SKIP_TITLE.search(title) or (skip_title and skip_title.search(title)):
            stats["skipped: not a student event, or cancelled"] += 1
            continue
        raw_location = text(event, "LOCATION")
        if AWAY_TITLE.search(title) or OTHER_CITY.search(raw_location):
            stats["skipped: away from campus"] += 1
            continue

        description = text(event, "DESCRIPTION")
        category = cats.from_campus_calendar(feed_categories, title)
        stats["category from table" if category else "category from title words"] += 1
        end = event.get("DTEND")
        listing = Listing(
            external_id=text(event, "UID"),
            title=title,
            category=category or cats.from_title(title, description),
            starts_at=start,
            ends_at=as_campus_time(end.dt) if end is not None else None,
            description=description,
            location=location(raw_location),
            url=text(event, "URL").replace("http://", "https://", 1) or None,
            free_food=cats.has_free_food(title, description),
        )
        stats["free food"] += listing.free_food
        result.listings.append(listing)
    return result
