"""Builds small iCal feeds for tests, with dates relative to now so they always fall in the window."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

NOW = datetime.now(timezone.utc).replace(microsecond=0)


def utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def floating(dt: datetime) -> str:
    """A time with no zone, the way the campus calendar writes it."""
    return dt.strftime("%Y%m%dT%H%M%S")


def calendar(*events: str) -> bytes:
    return "\r\n".join(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:TEST", *events, "END:VCALENDAR", ""]).encode()


def vevent(*lines: str) -> str:
    """One event from raw iCal lines such as 'SUMMARY:Open mic'."""
    return "\r\n".join(["BEGIN:VEVENT", *lines, "END:VEVENT"])


def later(days: float) -> datetime:
    return NOW + timedelta(days=days)
