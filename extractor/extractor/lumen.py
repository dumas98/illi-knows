"""Reads event flyers with a vision model on Lumen (NCSA's model gateway, free for campus).

Lumen speaks the OpenAI chat API, so this uses the `openai` package pointed at Lumen. The model returns
JSON held to the ExtractedEvents schema; Pydantic validates it, with one retry. See "Extraction with
Lumen" in docs/extractor-plan.md for the choices behind each setting.
"""

from __future__ import annotations

import base64
import io
import os
from datetime import date
from typing import Callable, Literal, Optional

from pydantic import BaseModel, Field, ValidationError

DEFAULT_BASE_URL = "https://lumen.ncsa.illinois.edu/v1"
DEFAULT_MODEL = "qwen3.8-27b"
MAX_SIDE = 1600  # pixels; larger screenshots cost more and read no better


class ExtractedEvent(BaseModel):
    title: str
    description: str = Field(description="One or two sentences from the flyer and caption; empty if none")
    category: Literal[
        "Music", "Arts", "Sports", "Career", "Talks", "Workshops", "Social", "Culture", "Faith", "Service"
    ]
    date: str = Field(description="YYYY-MM-DD")
    start_time: Optional[str] = Field(description="HH:MM, 24-hour, as printed")
    end_time: Optional[str] = Field(description="HH:MM, 24-hour, as printed")
    location: Optional[str] = Field(description="As written: 'Union courtyard', 'Siebel 1404'")
    host_name: Optional[str] = Field(description="The club or office hosting it")
    is_free: bool = Field(description="Free to attend. Food or merch for sale doesn't make it not free")
    price_cents: Optional[int] = Field(description="Entry price in cents, if it costs money to attend")
    free_food: bool = Field(description="Food is given out at no cost")
    maybe_not_event: bool = Field(description="An ad, a sublease, a job post, or anything people can't attend")


class ExtractedEvents(BaseModel):
    events: list[ExtractedEvent]


SYSTEM = """You read event announcements for the University of Illinois Urbana-Champaign campus
(Instagram posts, flyers, posters, screenshots) and list every event in them.
Copy titles and places as written; don't invent details that aren't there.
Write dates as YYYY-MM-DD and times as 24-hour HH:MM. If the year isn't shown, use the next date on or
after today. If no time is shown, leave start_time empty.
Categories: Music; Arts (theater, dance, film, exhibits); Sports (games, fitness); Career; Talks (lectures,
seminars, panels); Workshops (hands-on sessions); Social; Culture; Faith; Service (volunteering). Pick the closest.
is_free means free to attend: selling food or merch at the event doesn't change it.
Set free_food only when food is given out at no cost.
If it isn't an event people can attend (an ad, a sublease, a job post, a giveaway), set maybe_not_event."""


class LumenError(Exception):
    """Lumen refused or failed (no key, no coins left, unreachable). `stop` means don't try more images."""

    def __init__(self, message: str, stop: bool = False):
        super().__init__(message)
        self.stop = stop


Extract = Callable[[bytes, str, date], ExtractedEvents]


def prepare_image(data: bytes) -> tuple[bytes, str]:
    """Shrinks big images and returns (bytes, media type). Keeps small PNGs and JPEGs as they are."""
    from PIL import Image

    with Image.open(io.BytesIO(data)) as img:
        fmt = (img.format or "").upper()
        if max(img.size) <= MAX_SIDE and fmt in ("PNG", "JPEG"):
            return data, "image/png" if fmt == "PNG" else "image/jpeg"
        img = img.convert("RGB")
        img.thumbnail((MAX_SIDE, MAX_SIDE))
        out = io.BytesIO()
        img.save(out, "JPEG", quality=88)
        return out.getvalue(), "image/jpeg"


def lumen_extractor(api_key: str | None = None, model: str | None = None, base_url: str | None = None) -> Extract:
    """An Extract function backed by Lumen. Raises LumenError if there's no key."""
    key = api_key or os.environ.get("LUMEN_API_KEY", "")
    if not key:
        raise LumenError("Set LUMEN_API_KEY (in extractor/.env) to read flyers.", stop=True)
    import openai

    client = openai.OpenAI(
        base_url=base_url or os.environ.get("LUMEN_BASE_URL", DEFAULT_BASE_URL), api_key=key, timeout=120
    )
    model = model or os.environ.get("EXTRACTOR_MODEL", DEFAULT_MODEL)
    schema = ExtractedEvents.model_json_schema()

    def extract(image: bytes, caption: str, today: date) -> ExtractedEvents:
        data, media_type = prepare_image(image)
        url = f"data:{media_type};base64,{base64.b64encode(data).decode()}"
        messages = [
            {"role": "system", "content": SYSTEM},
            {
                "role": "user",
                "content": [
                    {"type": "image_url", "image_url": {"url": url}},
                    {"type": "text", "text": f"Today is {today.isoformat()}.\nPost caption: {caption or '(none)'}"},
                ],
            },
        ]
        last_error = ""
        for _attempt in range(2):  # one retry if the answer doesn't validate
            try:
                response = client.chat.completions.create(
                    model=model,
                    messages=messages,
                    response_format={
                        "type": "json_schema",
                        "json_schema": {"name": "events", "strict": True, "schema": schema},
                    },
                    extra_body={"chat_template_kwargs": {"enable_thinking": False}},
                )
            except openai.RateLimitError as e:
                quota = "insufficient_quota" in str(e)
                raise LumenError(
                    "Lumen coins are used up." if quota else "Lumen rate limit; try again later.", stop=True
                ) from e
            except openai.AuthenticationError as e:
                raise LumenError("Lumen rejected LUMEN_API_KEY.", stop=True) from e
            except openai.APIError as e:
                raise LumenError(f"Lumen error: {e}") from e
            try:
                return ExtractedEvents.model_validate_json(response.choices[0].message.content or "")
            except ValidationError as e:
                last_error = str(e).splitlines()[0]
        raise LumenError(f"The model's answer didn't match the format twice ({last_error}).")

    return extract
