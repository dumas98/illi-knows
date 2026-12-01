# Event extractor plan (Python)

How Illi-Knows fills its review queue automatically: a Python program reads campus calendars, flyer images, emails, and event web pages, turns each into event listings, and sends them to the API. It is a separate part of the project from the TypeScript app, and it never writes to MongoDB. Everything goes through `POST /api/ingest/listings` (see [ingestion-contract.md](ingestion-contract.md)), so every listing lands in the admin review queue first.

## The flow

Every source goes through the same five steps. Only step 1 differs per source.

```
1. Fetch        calendar feed / flyer image / email / web page
2. Normalize    → RawItem { source, external_id, text, images[], url, fetched_at }
3. Skip seen    content hash already processed? stop here
4. Extract      calendar: plain parsing · everything else: Lumen vision model, fixed JSON format
5. Send         POST /api/ingest/listings in batches of ≤200, log the results
```

- **RawItem** is the common shape: whatever the source, the rest of the pipeline sees text plus optional images plus a stable id.
- **Skip seen** keeps a small local state file (SQLite or JSON) of content hashes. Re-running the extractor costs nothing for things it has already read, and the API's `externalId` rule means a re-send only updates a listing that's still waiting for review.
- **Extract** returns zero, one, or many events per item: a newsletter email can hold ten events, and a sublease post holds none.
- **Send** reads the API's per-listing results (`created`, `updated`, `unchanged`, `invalid`) and logs the invalid ones with their errors.

### Rules the code enforces (not the model)

- **Time zones.** The model returns local date and time strings (`2026-12-04`, `19:00`) exactly as written. Code turns them into ISO 8601 with `zoneinfo.ZoneInfo("America/Chicago")`, which gets daylight saving right. Don't let the model compute offsets.
- **Missing years.** Flyers rarely print the year. Put today's date in the prompt and ask for the next occurrence. Set `dateFromImage: true` on **every** listing read from an image, whatever the model says: in testing, the model reported `year_was_guessed: false` for a flyer that showed no year.
- **Stable ids.** `externalId` must be the same every time the same event is read:

  | Source | externalId |
  |---|---|
  | Campus calendar | the iCal `UID` |
  | Instagram post | the post's shortcode, plus `#n` if it lists several events |
  | Email | the `Message-ID` header plus `#n` |
  | Web page | hash of page URL + event title + date |
  | Flyer photo | hash of the image file |

- **Sanity checks before sending:** end after start, start not more than a year away, category in the allowed list, title not empty. Anything that fails goes to the log instead of the API.

## Sources, easiest first

### 1. Campus calendar (no AI needed)

The university's master calendar has a public iCal feed. On 2026-11-30 the "General Events" calendar returned 1,289 events with ids, locations, categories, and links:

```
https://calendars.illinois.edu/icalGmail/7.ics?hourOffset=0&timeZone=America%2FChicago
```

- Found from the calendar's "add to calendar" export page: [calendars.illinois.edu/list/7](https://calendars.illinois.edu/list/7) → [export](https://calendars.illinois.edu/export/7). Department calendars have their own numbers (e.g. [calendars.illinois.edu/list/8197](https://calendars.illinois.edu/list/8197)) and the same export links. Use the list of [calendars included in General Events](https://calendars.illinois.edu/includedCalendars/7) to pick extra ones.
- Parse with the `icalendar` package. `DTSTART` has no time zone in this feed: treat it as `America/Chicago`.
- Map the calendar's `CATEGORIES` to ours with a small table (Performance → Arts, Athletics → Sports, Lecture → Talks, Career/Recruiting → Career…). Use the model only for the leftovers.
- **Flood warning:** 1,289 events would bury the review queue. Start with a filter (next 14 days, student-facing categories, skip "Office Hours", "Deadline", "Exhibition" running for months) and add the API change under "API follow-ups" below.

### 2. Flyer images (Instagram posts, posters, screenshots)

Simplest legitimate flow, which works on day one: **a flyer folder.** Team members drop images into a shared folder (Google Drive, or `extractor/inbox/` while developing): Instagram screenshots, photos of posters around the Union and Grainger, saved flyers. The extractor reads every new image with the Lumen vision model, sends the listings with `dateFromImage: true`, and moves the file to `done/`.

Later options:
- **"Submit a flyer" in the app:** a student uploads a photo on the website; the API stores it and the extractor (or the API itself) reads it. Needs image storage, for example Firebase Storage.
- **Instagram Graph API, "business discovery":** with our own Instagram *business* account and a Meta developer app, it can read recent public posts (caption, image URL, timestamp, link) of other business and creator accounts, which many clubs use. Check Meta's current permission and app-review requirements before building this.
- **Don't scrape Instagram** with a logged-in browser or a scraping library: it breaks Instagram's terms, gets accounts blocked, and breaks often.

### 3. Email

Create one inbox for the project (for example a Gmail account) and:
- **Subscribe it** to department newsletters and RSO mailing lists. Ask the list owners first.
- **Advertise it** ("forward any event email to …") so students and clubs can forward announcements.

The extractor reads new mail over IMAP (Gmail app password) or the Gmail API, sends the email body to the model, and also reads image or PDF attachments (flyers). One email usually means several events. Ads and personal mail come back as zero events, or as `maybeNotEvent`.

### 4. Event web pages without feeds

Venue and department pages such as Krannert Center, State Farm Center, Campus Recreation, the Illini Union, and department event pages. Fetch the page, strip it to its main text, and ask the model for every event on it. Re-run daily at most, skip pages whose content hash hasn't changed, respect `robots.txt` and each site's terms, and prefer an iCal or RSS link whenever a site has one (check first: many campus pages embed the calendars.illinois.edu feed).

### 5. OneIllinois (student organization events)

[one.illinois.edu](https://one.illinois.edu) is where most RSOs post events, but it requires a NetID login, so **don't scrape it**. Ask OneIllinois administration (one@illinois.edu) whether they offer a public feed or export, or invite clubs to post on Illi-Knows directly as organizers.

## Extraction with Lumen

The model runs on [Lumen](https://lumen.ncsa.illinois.edu/help/), NCSA's AI model gateway (the service behind Illinois Chat), provided by Illinois Computes at no cost. Each account has a coin budget; usage and the remaining balance are at `GET /v1/usage`.

- **Model:** `qwen3.8-27b`, which reads images ("Text, Image → Text", 256K context, 0.36 / 2.40 coins per million tokens). It has to be acknowledged once on Lumen's Models page. `qwen3.8-flash` is a cheaper backup (0.14 / 0.45) marked experimental; compare the two on the eval set. The model name is a setting (`EXTRACTOR_MODEL`), so switching needs no code change.
- **API:** OpenAI-compatible at `https://lumen.ncsa.illinois.edu/v1`, so the extractor uses the `openai` Python package with Lumen's address and key.
- **Images** go inside the request as base64 data URLs, so flyers never need to be uploaded anywhere.
- **Fixed JSON format:** `response_format` with a JSON schema generated from the Pydantic model. Lumen holds the model to the field list; the prompt must still spell out date and time formats, and Pydantic validates the answer, with one retry.
- **Reasoning off** (`chat_template_kwargs: {"enable_thinking": false}`): reading a flyer doesn't need it. Turn it back on only if the eval set shows hard flyers being misread.
- **Cost:** about 900 input and 110 output tokens per flyer, roughly **0.0006 coins**. The starting balance of 10 coins covers about 15,000 flyers.
- **Lumen's limits:** rate limits are per key, and a `429` with `insufficient_quota` means the coins ran out. Back off and retry on `rate_limit_exceeded`; stop the run on `insufficient_quota`. Questions about limits or scheduled use go to the "LLMs as a Service" Teams channel.
- **Backup provider:** keep the extract step behind one function, so the Claude API (`claude-opus-5-5` with structured outputs, its own paid key) could replace Lumen if it becomes unavailable.

### Tested on 2026-12-01

Two sample flyers drawn in code, sent through the example below:

| Flyer | Result | Time |
|---|---|---|
| Jazz Night, "Friday, Dec 11", 7:30–9:30 PM, Illini Union 314A, free | Every field right, year 2026 filled in | 1.1 s with reasoning off (4–12 s with it on) |
| Resume review + pizza, "Tues Dec 8 · 5-7pm", Grainger Library 335, "$3 pizza slices" | Date, times, place, host and category right; caption used in the description; marked not free (see below) | about 1 s |

Two things the eval set should cover: the model reported `year_was_guessed: false` when no year was printed (so code sets `dateFromImage` itself), and it marked the resume review as **not free** because the pizza costs $3. Decide the rule ("free to attend" vs "anything for sale") and put it in the prompt.

```python
import base64
import os
from datetime import date
from pathlib import Path
from typing import Literal, Optional

from openai import OpenAI
from pydantic import BaseModel, ValidationError


class ExtractedEvent(BaseModel):
    title: str
    description: str
    category: Literal["Music", "Arts", "Sports", "Career", "Talks", "Workshops", "Social", "Culture", "Faith", "Service"]
    free_food: bool           # food served at no cost (a tag, not a category)
    date: str                    # YYYY-MM-DD (year inferred if missing)
    start_time: Optional[str]    # HH:MM 24-hour, local campus time
    end_time: Optional[str]
    location: Optional[str]      # as written: "Union courtyard", "Siebel 1404"
    host_name: Optional[str]
    is_free: bool
    price_cents: Optional[int]
    year_was_guessed: bool
    maybe_not_event: bool


class ExtractedEvents(BaseModel):
    events: list[ExtractedEvent]


SYSTEM = """You read event announcements for the University of Illinois Urbana-Champaign campus
(flyers, Instagram posts, emails, web pages) and list every event in them.
Copy titles and places as written; don't invent details that aren't there.
Write dates as YYYY-MM-DD and times as 24-hour HH:MM.
Categories: Music, Arts (theater, dance, film, exhibits), Sports, Career, Talks (lectures, seminars),
Workshops, Social, Culture, Faith, Service. Pick the closest one. Set free_food if food is served at no cost.
If the year isn't shown, use the next occurrence after today and set year_was_guessed.
If it isn't an event people can attend (an ad, a sublease, a job post), set maybe_not_event."""

client = OpenAI(base_url="https://lumen.ncsa.illinois.edu/v1", api_key=os.environ["LUMEN_API_KEY"])
MODEL = os.environ.get("EXTRACTOR_MODEL", "qwen3.8-27b")


def extract_from_image(path: Path, caption: str = "") -> ExtractedEvents:
    media_type = "image/png" if path.suffix.lower() == ".png" else "image/jpeg"
    data_url = f"data:{media_type};base64,{base64.b64encode(path.read_bytes()).decode()}"
    messages = [
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": [
            {"type": "image_url", "image_url": {"url": data_url}},
            {"type": "text", "text": f"Today is {date.today().isoformat()}.\nPost caption: {caption or '(none)'}"},
        ]},
    ]
    for _attempt in range(2):  # one retry if the answer doesn't validate
        response = client.chat.completions.create(
            model=MODEL,
            messages=messages,
            response_format={"type": "json_schema", "json_schema": {
                "name": "events", "strict": True, "schema": ExtractedEvents.model_json_schema()}},
            extra_body={"chat_template_kwargs": {"enable_thinking": False}},
        )
        try:
            return ExtractedEvents.model_validate_json(response.choices[0].message.content or "")
        except ValidationError:
            continue
    return ExtractedEvents(events=[])  # logged by the caller and skipped
```

### Check quality with a small eval set

Before trusting it, collect about 30 real items: 15 flyers, 10 emails, 5 web pages, including a few that aren't events. Write down the correct answers by hand and score field by field (date, time, place, title). Rerun this whenever the prompt or model changes. It's also how to judge whether `qwen3.8-flash` is good enough, or whether reasoning needs to be on.

## Where it runs

- **Code:** an `extractor/` folder in this repository, managed with `uv` (`pyproject.toml`), checked with `ruff` and `pytest`. Tests use saved sample files, never live sites.
- **Settings:** environment variables `ILLI_KNOWS_API`, `INGEST_API_KEY`, `LUMEN_API_KEY`, optionally `EXTRACTOR_MODEL`, plus the inbox credentials. Never commit them. Locally they live in `extractor/.env` (ignored by git); for scheduled runs they are GitHub Actions secrets (`LUMEN_API_KEY` is already set).
- **Schedule:** a GitHub Actions workflow a few times a day (exact timing doesn't matter for ingestion), plus `python -m extractor run` by hand before a demo.

## Sprints

| # | Scope | Done when |
|---|---|---|
| E1 | Skeleton (`RawItem`, state file, ingest client, `run` command) + campus calendar with filters | Real campus events appear in the review queue |
| E2 | Flyer folder + Lumen vision extraction + eval set of 15 flyers | A dropped screenshot shows up in review with the right date and place |
| E3 | Email inbox (IMAP), multi-event emails, attachments | A forwarded newsletter becomes several listings |
| E4 | Two or three venue or department pages | Krannert or Campus Rec events arrive daily without duplicates |
| E5 | Instagram business discovery, or "Submit a flyer" in the app | Club posts arrive without anyone saving screenshots |

## API follow-ups this will need

- **Trusted sources:** let an admin mark a source (the campus calendar) as trusted, so its unflagged listings publish without manual review, or add "Approve all from this source" to the review queue. Otherwise the calendar alone floods the queue.
- **Flyer as cover image:** keep the flyer image and show it on the event page instead of the generated pattern. Needs image storage.
- **Recurring events:** "Every Tuesday" posts should become one listing per date, or a recurrence rule.

## More ideas

- Spot the same flyer posted twice with a perceptual image hash, and skip it before paying for extraction.
- Have the model return a confidence per field and flag low-confidence dates for reviewers.
- A GroupMe or Discord bot that clubs add to their chats, which forwards event announcements to the inbox.
- Weekly "what's new" digest email built from published events, as a reason for students to sign up.
- Track which source produced each published event, and spend effort on the sources that actually produce events people attend.
