from extractor import categories as cats
from extractor.listing import CATEGORIES


def test_tables_only_use_our_categories():
    assert set(cats.ONEILLINOIS.values()) <= set(CATEGORIES)
    assert set(cats.CAMPUS_CALENDAR.values()) <= set(CATEGORIES)
    assert set(cats.PRIORITY) == set(CATEGORIES)


def test_oneillinois_picks_by_priority_and_ignores_unknown_values():
    assert cats.from_oneillinois(["Social", "Spiritual"]) == "Faith"
    assert cats.from_oneillinois(["Academic", "Workshop"]) == "Workshops"
    assert cats.from_oneillinois(["BALLETFOLKLORICOMITOTIANI", "Dance"]) == "Arts"
    assert cats.from_oneillinois(["SPICMCAY"]) is None
    assert cats.from_oneillinois([]) is None


def test_campus_calendar_uses_the_title_for_some_categories():
    assert cats.from_campus_calendar(["Performance"], "Jazz Trombone Ensemble") == "Music"
    assert cats.from_campus_calendar(["Performance"], "The Nutcracker") == "Arts"
    assert cats.from_campus_calendar(["Religious/Cultural"], "Interfaith prayer breakfast") == "Faith"
    assert cats.from_campus_calendar(["Religious/Cultural"], "Lunar New Year festival") == "Culture"
    assert cats.from_campus_calendar(["Informational"], "Spring internship info night") == "Career"
    assert cats.from_campus_calendar(["Informational"], "Library tour") is None
    assert cats.from_campus_calendar(["Lecture", "Social/Informal Event"], "Talk and reception") == "Talks"


def test_title_words_fill_the_gaps():
    assert cats.from_title("Gingerbread House Decorating") == "Workshops"
    assert cats.from_title("Blood Drive") == "Service"
    assert cats.from_title("Pitch It in 60 Seconds", "Meet employers and practice your pitch") == "Career"
    assert cats.from_title("Mahjong Nights") == "Social"


def test_free_food():
    assert cats.has_free_food("Study break", "Free pizza while it lasts!")
    assert cats.has_free_food("Info night", "Dinner will be provided.")
    assert cats.has_free_food("Reception", "Light refreshments")
    assert not cats.has_free_food("Canned food drive", "Bring non-perishables.")
    assert not cats.has_free_food("Food truck Friday", "Pay at each truck.")
