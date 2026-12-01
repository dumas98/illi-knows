from datetime import timedelta

from conftest import NOW, calendar, floating, later, utc, vevent

from extractor.listing import CAMPUS_TZ
from extractor.sources import campus_calendar, oneillinois


def one(uid, title, start, *extra, end=None, category="Social", location="Sign in to download the location"):
    end = end or start + timedelta(hours=2)
    return vevent(
        f"UID:{uid}",
        f"SUMMARY:{title}",
        f"DTSTART:{utc(start)}",
        f"DTEND:{utc(end)}",
        f"CATEGORIES:{category}",
        'ORGANIZER;CN="Illini Swing Society":mailto:noreply@one.illinois.edu',
        f"LOCATION:{location}",
        f"URL:https://one.illinois.edu/rsvp?id={uid}",
        *extra,
    )


def test_oneillinois_keeps_public_events_and_skips_internal_ones():
    start = later(2)
    feed = calendar(
        one(
            "a1",
            "Winter swing social",
            start,
            r"DESCRIPTION:Live band and free pizza.\n---\nEvent Details: https://one.illinois.edu/rsvp?id=a1",
            category="Dance,Social",
        ),
        one("a2", "Exec board", later(3)),
        one("a3", "Officer Meetings", later(3)),
        one("a4", "Lindy basics", later(3), category="Meeting"),
        one("a5", "Swing social (COPY)", later(3)),
        one("a6", "CANCELLED: Holiday party", later(3)),
        one("a7", "Spring showcase", later(40)),
        one("a8", "Yesterday's social", later(-1)),
        one(
            "a9",
            "Dance on the quad",
            later(4),
            category="BALLETFOLKLORICOMITOTIANI",
            location="Anniversary Plaza, OneIllinois Administration, 1401 West Green Street, Urbana, Illinois 61801",
        ),
    )
    result = oneillinois.listings(feed, NOW, days=14)
    assert [x.external_id for x in result.listings] == ["a1", "a9"]
    assert result.stats["skipped: internal-looking title"] == 4
    assert result.stats["skipped: meeting or training category"] == 1
    assert result.stats["outside the window"] == 2

    social = result.listings[0].to_json()
    assert social["category"] == "Arts"  # Dance beats Social in the priority order
    assert social["hostName"] == "Illini Swing Society"
    assert social["description"] == "Live band and free pizza."
    assert social["freeFood"] is True
    assert "location" not in social  # hidden behind sign-in: never fetched
    assert social["locationAtSource"] is True
    assert social["url"] == "https://one.illinois.edu/rsvp?id=a1"
    assert social["startsAt"] == start.astimezone(CAMPUS_TZ).isoformat()

    quad = result.listings[1].to_json()
    assert quad["location"] == "Anniversary Plaza"
    assert "locationAtSource" not in quad
    assert quad["category"] == "Arts"  # club-name category ignored; "dance" in the title


def campus(uid, title, start, *extra, category="Lecture", location="Lincoln Hall Theater — 702 S. Wright St, Urbana"):
    return vevent(
        f"UID:{uid}",
        f"SUMMARY:{title}",
        f"DTSTART;TZID=America/Chicago:{floating(start)}",
        f"DTEND;TZID=America/Chicago:{floating(start + timedelta(hours=1))}",
        f"CATEGORIES:{category}",
        "ORGANIZER:staffer@illinois.edu",
        f"LOCATION:{location}",
        "URL:http://calendars.illinois.edu/calendar/calendar/detail/7?key=1",
        *extra,
    )


def test_campus_calendar_reads_campus_time_and_skips_what_isnt_for_students():
    start = later(2).astimezone(CAMPUS_TZ).replace(hour=19, minute=0, second=0, tzinfo=None)
    feed = calendar(
        campus("c1", "Public lecture: Black holes", start),
        campus("c2", "Jazz Trombone Ensemble", start, category="Performance", location="None"),
        campus("c3", "Frankenstein at 200", start, category="Exhibition"),
        campus("c4", "Illini Women's Basketball at Wisconsin", start, category="Athletics (DIA)"),
        campus("c5", "Illini Volleyball vs Colorado", start, category="Athletics (DIA)", location="Dallas, Texas"),
        campus("c6", "Illini Men's Basketball vs Penn State", start, category="Athletics (DIA)",
               location="Champaign, Ill., State Farm Center"),
        campus("c7", "Final Exams Begin", start, category="Other"),
        campus("c8", "Make Your Canvas Courses Accessible", start, category="Conference/Workshop"),
        vevent("UID:c9", "SUMMARY:Home meet", f"DTSTART;VALUE=DATE:{start:%Y%m%d}", "CATEGORIES:Athletics (DIA)"),
    )  # fmt: skip
    result = campus_calendar.listings(feed, NOW, days=14)
    assert [x.external_id for x in result.listings] == ["c1", "c2", "c6"]
    assert result.stats["skipped: away from campus"] == 2
    assert result.stats["skipped: all-day (no start time)"] == 1

    lecture, concert, game = (x.to_json() for x in result.listings)
    assert lecture["startsAt"].endswith(("-06:00", "-05:00"))
    assert lecture["startsAt"][11:16] == "19:00"
    assert lecture["category"] == "Talks"
    assert lecture["location"] == "Lincoln Hall Theater"
    assert lecture["url"].startswith("https://calendars.illinois.edu/")
    assert "hostName" not in lecture  # the organizer is a person's email: never sent
    assert concert["category"] == "Music"
    assert "location" not in concert
    assert game["category"] == "Sports"


def test_grainger_seminars_reuse_the_campus_format_and_skip_phd_exams():
    from extractor.sources import grainger_seminars

    start = later(3).astimezone(CAMPUS_TZ).replace(hour=16, minute=0, second=0, tzinfo=None)
    feed = calendar(
        campus("g1", 'CAP Seminar Series: Phaedra Curlin, "Designing Secure Systems"', start,
               category="Seminar/Symposium", location="2405 Siebel Center for Computer Science"),
        campus("g2", "Final Exam: Jane Doe", start, category="Seminar/Symposium"),
        campus("g3", "Prelim Exam: John Roe", start, category="Seminar/Symposium"),
        campus("g4", "PhD Final Defense – Mashiat Hossain", start, category="Seminar/Symposium"),
        campus("g5", "Dissertation Defense: Sam Poe", start, category="Seminar/Symposium"),
    )  # fmt: skip
    result = grainger_seminars.listings(feed, NOW, days=14)
    assert result.source["name"] == "Grainger seminars"
    assert [x.external_id for x in result.listings] == ["g1"]
    seminar = result.listings[0].to_json()
    assert seminar["category"] == "Talks"
    assert seminar["location"] == "2405 Siebel Center for Computer Science"
