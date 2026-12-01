"""Grainger College of Engineering seminars and speaker series (calendars.illinois.edu calendar 2995).

The page students see is https://grainger.illinois.edu/calendars/seminars. Same feed format as the
campus calendar; none of its events were in "General Events" when this was added (2026-12-01).
"""

from __future__ import annotations

import re
from datetime import datetime

from ..feeds import FeedResult
from . import campus_calendar

NAME = "grainger"
FEED_URL = "https://calendars.illinois.edu/icalGmail/2995.ics?hourOffset=0&timeZone=America%2FChicago"
SOURCE = {"kind": "event_board", "name": "Grainger seminars", "url": "https://grainger.illinois.edu/calendars/seminars"}

# PhD final exams and prelims are listed by the student's name ("Final Exam: Jane Doe"). On Discover they
# read like class exams and name individual students, so they're left out.
SKIP_TITLE = re.compile(
    r"^\W*(final exam|prelim\w*)\b|\b(phd|doctoral|thesis|dissertation|final)\b[^:]*\bdefen[cs]e\b", re.I
)


def listings(data: bytes, now: datetime, days: int = 14) -> FeedResult:
    return campus_calendar.listings(data, now, days, source=SOURCE, skip_title=SKIP_TITLE)
