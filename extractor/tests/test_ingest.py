import json
import urllib.error

import pytest
from conftest import NOW, calendar, later, utc, vevent

from extractor import cli
from extractor.ingest import IngestError, send

SOURCE = {"kind": "event_board", "name": "Test feed"}


class FakeApi:
    def __init__(self, fail_first=0):
        self.calls = []
        self.fail_first = fail_first

    def __call__(self, url, body, headers):
        self.calls.append((url, body, headers))
        if self.fail_first:
            self.fail_first -= 1
            raise urllib.error.URLError("server waking up")
        results = []
        for item in body["listings"]:
            if item["title"] == "bad":
                results.append({"externalId": item["externalId"], "result": "invalid", "errors": {"title": ["no"]}})
            else:
                results.append({"externalId": item["externalId"], "result": "created", "flags": ["location_missing"]})
        counts = {k: sum(r["result"] == k for r in results) for k in ("created", "updated", "unchanged", "invalid")}
        return {"counts": counts, "results": results}


def items(n):
    return [{"externalId": str(i), "title": "bad" if i == 7 else f"Event {i}"} for i in range(n)]


def test_sends_batches_of_200_and_adds_up_the_results():
    api = FakeApi()
    summary = send("http://localhost:4000/", "key-123", SOURCE, items(450), post=api)
    assert [len(body["listings"]) for _, body, _ in api.calls] == [200, 200, 50]
    assert api.calls[0][0] == "http://localhost:4000/api/ingest/listings"
    assert api.calls[0][2] == {"X-Api-Key": "key-123"}
    assert summary.counts == {"created": 449, "updated": 0, "unchanged": 0, "invalid": 1}
    assert summary.flags["location_missing"] == 449
    assert summary.invalid[0]["externalId"] == "7"


def test_retries_while_the_server_wakes_up_but_not_on_a_refusal():
    api = FakeApi(fail_first=2)
    assert send("http://x", "k", SOURCE, items(3), post=api, wait=0).counts["created"] == 3
    assert len(api.calls) == 3

    def refuse(url, body, headers):
        raise IngestError("The API answered 401: Missing or wrong X-Api-Key")

    with pytest.raises(IngestError):
        send("http://x", "k", SOURCE, items(3), post=refuse, wait=0)


def test_dry_run_writes_the_listings_and_sends_nothing(tmp_path, monkeypatch):
    feed = tmp_path / "one.ics"
    feed.write_bytes(
        calendar(
            vevent(
                "UID:x1",
                "SUMMARY:Board game night",
                f"DTSTART:{utc(later(1))}",
                "CATEGORIES:Social",
                "LOCATION:TBD",
            )
        )
    )
    monkeypatch.setattr(cli, "load_env", lambda: None)
    monkeypatch.setattr(cli, "send", lambda *a, **k: pytest.fail("a dry run must not send"))
    out = tmp_path / "out.json"
    code = cli.main(["run", "--source", "oneillinois", "--file", f"oneillinois={feed}", "--dry-run", "--out", str(out)])
    assert code == 0
    written = json.loads(out.read_text())
    assert [x["title"] for x in written["oneillinois"][0]["listings"]] == ["Board game night"]
    assert NOW < later(1)


def test_sending_needs_a_key(monkeypatch, capsys):
    monkeypatch.setattr(cli, "load_env", lambda: None)
    monkeypatch.delenv("INGEST_API_KEY", raising=False)
    assert cli.main(["run", "--source", "campus"]) == 2
    assert "INGEST_API_KEY" in capsys.readouterr().err


def test_a_feed_that_is_not_a_calendar_is_reported_not_crashed(tmp_path, monkeypatch, capsys):
    page = tmp_path / "page.ics"
    page.write_text("<html><body>Sign in</body></html>")
    monkeypatch.setattr(cli, "load_env", lambda: None)
    assert cli.main(["run", "--source", "grainger", "--file", f"grainger={page}", "--dry-run"]) == 1
    assert "grainger: couldn't read the feed" in capsys.readouterr().err
