"""One module per event source. Each exposes NAME, FEED_URL and listings(data, now, days) -> FeedResult."""

from . import campus_calendar, grainger_seminars, oneillinois

SOURCES = {m.NAME: m for m in (oneillinois, campus_calendar, grainger_seminars)}
