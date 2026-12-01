from datetime import datetime, timedelta

from extractor.listing import CAMPUS_TZ, Listing, clip, problems, utc_now


def make(**extra):
    fields = dict(
        external_id="uid-1",
        title="Open mic",
        category="Music",
        starts_at=datetime(2026, 12, 4, 19, 0, tzinfo=CAMPUS_TZ),
    )
    fields.update(extra)
    return Listing(**fields)


def test_json_uses_campus_offsets_across_daylight_saving():
    winter = make().to_json()
    summer = make(starts_at=datetime(2027, 4, 2, 19, 0, tzinfo=CAMPUS_TZ)).to_json()
    assert winter["startsAt"] == "2026-12-04T19:00:00-06:00"
    assert summer["startsAt"] == "2027-04-02T19:00:00-05:00"


def test_json_leaves_out_empty_and_unusable_fields():
    start = datetime(2026, 12, 4, 19, 0, tzinfo=CAMPUS_TZ)
    out = make(ends_at=start, url="javascript:alert(1)", location="", free_food=False).to_json()
    assert set(out) == {"externalId", "title", "category", "startsAt"}
    out = make(ends_at=start + timedelta(hours=2), url="https://one.illinois.edu/rsvp?id=1", free_food=True).to_json()
    assert out["endsAt"] == "2026-12-04T21:00:00-06:00"
    assert out["url"].startswith("https://")
    assert out["freeFood"] is True


def test_text_is_cut_to_the_api_limits():
    out = make(title="Big " * 50, description="word " * 2000, host_name="H" * 300).to_json()
    assert len(out["title"]) <= 120 and out["title"].endswith("…")
    assert len(out["description"]) <= 5000
    assert len(out["hostName"]) <= 100
    assert clip("one\n\n\ntwo   three", 50, multiline=True) == "one\n\ntwo three"


def test_sanity_checks():
    now = utc_now()
    assert problems(make(starts_at=now + timedelta(days=3)), now) == []
    assert "unknown category 'Food'" in problems(make(category="Food", starts_at=now), now)
    assert "starts more than a year from now" in problems(make(starts_at=now + timedelta(days=400)), now)
    assert "empty title" in problems(make(title="  ", starts_at=now), now)
