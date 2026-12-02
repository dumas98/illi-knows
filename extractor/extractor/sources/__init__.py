"""Event sources.

Feeds (oneillinois, campus, grainger) expose NAME, FEED_URL and listings(data, now, days) -> FeedResult.
The flyer folder (flyers) sets IS_FOLDER and exposes collect(now, extract) -> list[FeedResult].
"""

from . import campus_calendar, flyers, grainger_seminars, oneillinois

SOURCES = {m.NAME: m for m in (oneillinois, campus_calendar, grainger_seminars, flyers)}
