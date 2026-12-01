"""Sends listings to POST /api/ingest/listings (docs/ingestion-contract.md)."""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from collections import Counter
from dataclasses import dataclass, field
from typing import Any, Callable

from .feeds import USER_AGENT

BATCH_SIZE = 200  # the API's limit per request


class IngestError(Exception):
    """The API refused the whole request (bad key, not configured, malformed batch)."""


@dataclass
class IngestSummary:
    counts: Counter = field(default_factory=Counter)
    flags: Counter = field(default_factory=Counter)
    invalid: list[dict[str, Any]] = field(default_factory=list)


Post = Callable[[str, dict[str, Any], dict[str, str]], dict[str, Any]]


def http_post(url: str, body: dict[str, Any], headers: dict[str, str], timeout: int = 90) -> dict[str, Any]:
    """POSTs JSON and returns the JSON reply. Raises IngestError with the API's message on 4xx."""
    data = json.dumps(body).encode()
    request = urllib.request.Request(
        url, data=data, method="POST", headers={"Content-Type": "application/json", "User-Agent": USER_AGENT, **headers}
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 (configured API URL)
            return json.loads(response.read())
    except urllib.error.HTTPError as e:
        try:
            message = json.loads(e.read()).get("error", {}).get("message", "")
        except (ValueError, AttributeError):
            message = ""
        if 400 <= e.code < 500:
            raise IngestError(f"The API answered {e.code}: {message or e.reason}") from None
        raise


def send(
    api: str,
    key: str,
    source: dict[str, Any],
    listings: list[dict[str, Any]],
    post: Post = http_post,
    retries: int = 2,
    wait: float = 15.0,
) -> IngestSummary:
    """Sends listings in batches of 200. Retries a batch when the server is waking up or briefly down."""
    summary = IngestSummary()
    url = api.rstrip("/") + "/api/ingest/listings"
    for i in range(0, len(listings), BATCH_SIZE):
        batch = listings[i : i + BATCH_SIZE]
        for attempt in range(retries + 1):
            try:
                reply = post(url, {"source": source, "listings": batch}, {"X-Api-Key": key})
                break
            except IngestError:
                raise
            except (urllib.error.URLError, TimeoutError, ConnectionError):
                if attempt == retries:
                    raise
                time.sleep(wait * (attempt + 1))
        summary.counts.update(reply["counts"])
        for r in reply["results"]:
            summary.flags.update(r.get("flags", []))
            if r["result"] == "invalid":
                summary.invalid.append(r)
    return summary
