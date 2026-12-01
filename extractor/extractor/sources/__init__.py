"""One module per event source. Each exposes NAME, FEED_URL and listings(data, now, days) -> FeedResult."""

from . import campus_calendar, oneillinois

SOURCES = {oneillinois.NAME: oneillinois, campus_calendar.NAME: campus_calendar}
