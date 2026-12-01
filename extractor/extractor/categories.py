"""Our ten categories, the lookup tables from each feed's categories, and the free-food rule.

See "Categories and the free-food tag" in docs/extractor-plan.md.
"""

from __future__ import annotations

import re
from collections.abc import Iterable

# When an event matches several categories, the first one in this order wins.
PRIORITY = ("Faith", "Service", "Culture", "Music", "Arts", "Sports", "Career", "Workshops", "Talks", "Social")

ONEILLINOIS = {
    "Music": "Music",
    "A Cappella": "Music",
    "K-Pop": "Music",
    "Dance": "Arts",
    "Performance": "Arts",
    "Art": "Arts",
    "Film": "Arts",
    "Movies": "Arts",
    "Creative": "Arts",
    "Writing": "Arts",
    "Poetry": "Arts",
    "Athletic/Sports": "Sports",
    "Wellness": "Sports",
    "Health": "Sports",
    "Business": "Career",
    "Professional Development": "Career",
    "Professional": "Career",
    "Corporate Presentation": "Career",
    "Networking": "Career",
    "Academic": "Talks",
    "Lecture": "Talks",
    "Educational/Awareness": "Talks",
    "Presentation": "Talks",
    "Science": "Talks",
    "STEM": "Talks",
    "Workshop": "Workshops",
    "Craft": "Workshops",
    "Social": "Social",
    "Community": "Social",
    "Cultural": "Culture",
    "Culture": "Culture",
    "Spiritual": "Faith",
    "Bible Study": "Faith",
    "Religion": "Faith",
    "Jewish": "Faith",
    "CRU": "Faith",
    "Community Service": "Service",
    "Volunteering": "Service",
    "Volunteer Opportunities": "Service",
    "Fundraiser": "Service",
}

CAMPUS_CALENDAR = {
    "Performance": "Arts",
    "Athletics (DIA)": "Sports",
    "Health/Fitness": "Sports",
    "Professional Development": "Career",
    "Lecture": "Talks",
    "Seminar/Symposium": "Talks",
    "Conference/Workshop": "Workshops",
    "Social/Informal Event": "Social",
    "Reception/Open House": "Social",
    "Festival/Celebration": "Social",
    "Religious/Cultural": "Culture",
    "Community Service": "Service",
}

_MUSIC_WORDS = "concert|recital|ensemble|orchestra|symphony|choir|chorus|jazz|band|quartet|opera"
_MUSIC_TITLE = re.compile(rf"\b({_MUSIC_WORDS})\b", re.I)
_CAREER_TITLE = re.compile(r"\b(career|recruit\w*|internship|employer|job fair|hiring)\b", re.I)
_FAITH_TITLE = re.compile(r"\b(worship|prayer|mass|service|bible|shabbat|church|mosque|temple)\b", re.I)

# Used when no feed category matches. Checked in order; the first match wins.
_KEYWORDS = [
    ("Faith", r"worship|prayer|bible|shabbat|church|mosque|ministry|fellowship"),
    ("Service", r"volunteer\w*|blood drive|food drive|fundrais\w*|donat\w*|charity"),
    ("Culture", r"cultur\w*|heritage|diwali|lunar new year|holi|eid|kwanzaa|international night"),
    ("Music", _MUSIC_WORDS + "|a cappella|open mic|karaoke"),
    ("Arts", r"film|screening|movie|theat\w*|dance|gallery|exhibit\w*|poetry|art show|showcase|improv"),
    ("Sports", r"tournament|yoga|5k|fitness|basketball|soccer|volleyball|climbing|game day|match|skate"),
    ("Career", r"careers?|recruit\w*|resumes?|interviews?|internships?|networking|info sessions?|employers?"),
    ("Workshops", r"workshop|bootcamp|class|lesson|hands-on|making|decorating|craft\w*"),
    ("Talks", r"lecture|talk|seminar|colloquium|symposium|panel|speaker|town hall|q&a|book club"),
]
_KEYWORD_RES = [(cat, re.compile(rf"\b({words})\b", re.I)) for cat, words in _KEYWORDS]

_FREE_FOOD = re.compile(
    r"\bfree (food|pizza|dinner|lunch|breakfast|snacks?|boba|donuts?|tacos|bagels)\b"
    r"|\b(pizza|refreshments)\b"
    r"|\b(food|snacks|dinner|lunch|breakfast|drinks) (will be |are |is )?(provided|served)\b",
    re.I,
)


def first_by_priority(found: Iterable[str]) -> str | None:
    found = set(found)
    return next((c for c in PRIORITY if c in found), None)


def from_oneillinois(categories: Iterable[str]) -> str | None:
    """Our category from OneIllinois's categories, or None if none of them is in the table."""
    return first_by_priority(ONEILLINOIS[c] for c in categories if c in ONEILLINOIS)


def from_campus_calendar(categories: Iterable[str], title: str) -> str | None:
    """Our category from the campus calendar's categories. Some depend on words in the title."""
    found = set()
    for c in categories:
        if c == "Performance" and _MUSIC_TITLE.search(title):
            found.add("Music")
        elif c == "Informational" and _CAREER_TITLE.search(title):
            found.add("Career")
        elif c == "Religious/Cultural" and _FAITH_TITLE.search(title):
            found.add("Faith")
        elif c in CAMPUS_CALENDAR:
            found.add(CAMPUS_CALENDAR[c])
    return first_by_priority(found)


def from_title(title: str, description: str = "") -> str:
    """Best guess from words in the title (then the description) when the feed's categories don't help."""
    for text in (title, description[:500]):
        for category, pattern in _KEYWORD_RES:
            if pattern.search(text):
                return category
    return "Social"


def has_free_food(*texts: str) -> bool:
    return any(_FREE_FOOD.search(t or "") for t in texts)
