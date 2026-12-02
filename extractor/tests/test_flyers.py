import io
from datetime import date, timedelta

import pytest
from conftest import NOW
from PIL import Image

from extractor import cli
from extractor.listing import CAMPUS_TZ
from extractor.lumen import ExtractedEvent, ExtractedEvents, LumenError, prepare_image
from extractor.sources import flyers

TODAY = NOW.astimezone(CAMPUS_TZ).date()


def png(color="orange", size=(40, 60)) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, "PNG")
    return out.getvalue()


def event(**extra) -> ExtractedEvent:
    fields = dict(
        title="Jazz Night",
        description="Live combo.",
        category="Music",
        date=(TODAY + timedelta(days=5)).isoformat(),
        start_time="21:00",
        end_time="01:00",
        location="Illini Union 314A",
        host_name="Illini Jazz Collective",
        is_free=True,
        price_cents=None,
        free_food=True,
        maybe_not_event=False,
    )
    fields.update(extra)
    return ExtractedEvent(**fields)


class FakeModel:
    """Stands in for Lumen: answers by file content, records what it was asked."""

    def __init__(self, answers):
        self.answers = answers
        self.calls = []

    def __call__(self, image: bytes, caption: str, today: date) -> ExtractedEvents:
        self.calls.append((image, caption, today))
        answer = self.answers[len(self.calls) - 1]
        if isinstance(answer, Exception):
            raise answer
        return ExtractedEvents(events=answer)


@pytest.fixture
def inbox(tmp_path):
    (tmp_path / "@AcousticClub").mkdir()
    (tmp_path / "@AcousticClub" / "post.png").write_bytes(png("blue"))
    (tmp_path / "@AcousticClub" / "post.txt").write_text("https://www.instagram.com/p/C9x8Yb1LmQ2/\nSign-ups at 8:45!")
    (tmp_path / "poster.jpg").write_bytes(png("orange"))
    (tmp_path / "done").mkdir()
    (tmp_path / "done" / "old.png").write_bytes(png("gray"))
    (tmp_path / "notes.md").write_text("not an image")
    return tmp_path


def test_reads_each_image_once_per_account_and_builds_listings(inbox):
    model = FakeModel([[event()], [event(title="Sublet", maybe_not_event=True, is_free=False, price_cents=None)]])
    results = flyers.collect(NOW, model, inbox)
    by_name = {r.source["name"]: r for r in results}
    assert set(by_name) == {"Flyer folder", "@acousticclub"}
    assert by_name["@acousticclub"].source == {
        "kind": "instagram",
        "name": "@acousticclub",
        "handle": "acousticclub",
        "url": "https://www.instagram.com/acousticclub/",
    }
    assert by_name["Flyer folder"].source == {"kind": "word_of_mouth", "name": "Flyer folder"}
    assert len(model.calls) == 2  # done/ and non-images are ignored
    assert any(c[1] == "Sign-ups at 8:45!" for c in model.calls)

    jazz = by_name["@acousticclub"].listings[0].to_json()
    assert jazz["title"] == "Jazz Night"
    assert jazz["startsAt"].endswith(("-06:00", "-05:00")) and jazz["startsAt"][11:16] == "21:00"
    assert jazz["endsAt"][11:16] == "01:00" and jazz["endsAt"][:10] > jazz["startsAt"][:10]  # ends after midnight
    assert jazz["url"] == "https://www.instagram.com/p/C9x8Yb1LmQ2/"
    assert jazz["externalId"].startswith("flyer-") and jazz["externalId"].endswith("#1")
    assert jazz["dateFromImage"] is True and jazz["freeFood"] is True
    assert jazz["price"] == {"isFree": True}

    sublet = by_name["Flyer folder"].listings[0].to_json()
    assert sublet["maybeNotEvent"] is True
    assert sublet["price"] == {"isFree": True}  # not free but no price given: treated as free, flagged anyway


def test_skips_what_cannot_be_a_listing(inbox):
    model = FakeModel([
        [event(start_time=None), event(date="someday"), event(date=(TODAY - timedelta(days=3)).isoformat())],
        [],
    ])  # fmt: skip
    results = flyers.collect(NOW, model, inbox)
    stats = sum((r.stats for r in results), start=type(results[0].stats)())
    assert stats["skipped: no start time"] == 1
    assert stats["skipped: date unreadable"] == 1
    assert stats["skipped: already over"] == 1
    assert stats["images with no event"] == 1
    assert all(not r.listings for r in results)


def test_moves_images_to_done_only_after_sending_and_keeps_failures(inbox):
    model = FakeModel([[event()], LumenError("model answered nonsense")])
    results = flyers.collect(NOW, model, inbox)
    for r in results:
        if r.after_send:
            r.after_send()
    assert (inbox / "done" / "@AcousticClub" / "post.png").exists()
    assert (inbox / "done" / "@AcousticClub" / "post.txt").exists()
    assert (inbox / "poster.jpg").exists()  # the model failed on it: try again next run


def test_stops_when_lumen_is_out_of_coins(inbox):
    model = FakeModel([LumenError("Lumen coins are used up.", stop=True), [event()]])
    flyers.collect(NOW, model, inbox)
    assert len(model.calls) == 1


def test_needs_a_key_only_when_there_are_images(tmp_path):
    assert flyers.collect(NOW, None, tmp_path) == []
    (tmp_path / "a.png").write_bytes(png())
    with pytest.raises(LumenError):
        flyers.collect(NOW, None, tmp_path)


def test_big_screenshots_are_shrunk_before_sending():
    data, media = prepare_image(png(size=(1170, 2532)))
    assert media == "image/jpeg"
    with Image.open(io.BytesIO(data)) as img:
        assert max(img.size) == 1600
    small = png()
    assert prepare_image(small) == (small, "image/png")


def test_run_sends_flyers_and_moves_them(inbox, monkeypatch, capsys):
    monkeypatch.setattr(cli, "load_env", lambda: None)
    monkeypatch.setenv("FLYER_DIR", str(inbox))
    monkeypatch.setenv("INGEST_API_KEY", "k")
    monkeypatch.setattr(cli, "make_extractor", lambda: FakeModel([[event()], [event(title="Poster show")]]))
    sent = []

    def fake_send(api, key, source, listings):
        sent.append((source["name"], [x["title"] for x in listings]))
        from extractor.ingest import IngestSummary

        s = IngestSummary()
        s.counts.update(created=len(listings))
        return s

    monkeypatch.setattr(cli, "send", fake_send)
    assert cli.main(["run", "--source", "flyers"]) == 0
    assert sorted(sent) == [("@acousticclub", ["Jazz Night"]), ("Flyer folder", ["Poster show"])]
    assert not (inbox / "poster.jpg").exists() and (inbox / "done" / "poster.jpg").exists()
    assert "moved 1 images to done/" in capsys.readouterr().out
