# Event extractor plan (Python)

How Illi-Knows fills its review queue automatically: a Python program reads campus calendars, flyer images, emails, and event web pages, turns each into event listings, and sends them to the API. It is a separate part of the project from the TypeScript app, and it never writes to MongoDB. Everything goes through `POST /api/ingest/listings` (see [ingestion-contract.md](ingestion-contract.md)), so every listing lands in the admin review queue first.

## The flow

Every source goes through the same five steps. Only step 1 differs per source.

```
1. Fetch        calendar feed / flyer image / email / web page
2. Normalize    → RawItem { source, external_id, text, images[], url, fetched_at }
3. Skip seen    content hash already processed? stop here
4. Extract      calendar: plain parsing · everything else: Claude, structured output
5. Send         POST /api/ingest/listings in batches of ≤200, log the results
```

- **RawItem** is the common shape: whatever the source, the rest of the pipeline sees text plus optional images plus a stable id.
- **Skip seen** keeps a small local state file (SQLite or JSON) of content hashes. Re-running the extractor costs nothing for things it has already read, and the API's `externalId` rule means a re-send only updates a listing that's still waiting for review.
- **Extract** returns zero, one, or many events per item: a newsletter email can hold ten events, and a sublease post holds none.
- **Send** reads the API's per-listing results (`created`, `updated`, `unchanged`, `invalid`) and logs the invalid ones with their errors.

### Rules the code enforces (not the model)

- **Time zones.** The model returns local date and time strings (`2026-12-04`, `19:00`) exactly as written. Code turns them into ISO 8601 with `zoneinfo.ZoneInfo("America/Chicago")`, which gets daylight saving right. Don't let the model compute offsets.
- **Missing years.** Flyers rarely print the year. Put today's date in the prompt, ask for the next occurrence, and set `dateFromImage: true` so a reviewer double-checks it.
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
- Map the calendar's `CATEGORIES` to our five categories with a small table (Performance → Music or Arts, Athletics → Sports, Career/Recruiting → Career…). Use Claude only for the leftovers.
- **Flood warning:** 1,289 events would bury the review queue. Start with a filter (next 14 days, student-facing categories, skip "Office Hours", "Deadline", "Exhibition" running for months) and add the API change under "API follow-ups" below.

### 2. Flyer images (Instagram posts, posters, screenshots)

Simplest legitimate flow, which works on day one: **a flyer folder.** Team members drop images into a shared folder (Google Drive, or `extractor/inbox/` while developing): Instagram screenshots, photos of posters around the Union and Grainger, saved flyers. The extractor reads every new image with Claude's vision, sends the listings with `dateFromImage: true`, and moves the file to `done/`.

Later options:
- **"Submit a flyer" in the app:** a student uploads a photo on the website; the API stores it and the extractor (or the API itself) reads it. Needs image storage, for example Firebase Storage.
- **Instagram Graph API, "business discovery":** with our own Instagram *business* account and a Meta developer app, it can read recent public posts (caption, image URL, timestamp, link) of other business and creator accounts, which many clubs use. Check Meta's current permission and app-review requirements before building this.
- **Don't scrape Instagram** with a logged-in browser or a scraping library: it breaks Instagram's terms, gets accounts blocked, and breaks often.

### 3. Email

Create one inbox for the project (for example a Gmail account) and:
- **Subscribe it** to department newsletters and RSO mailing lists. Ask the list owners first.
- **Advertise it** ("forward any event email to …") so students and clubs can forward announcements.

The extractor reads new mail over IMAP (Gmail app password) or the Gmail API, sends the email body to Claude, and also reads image or PDF attachments (flyers). One email usually means several events. Ads and personal mail come back as zero events, or as `maybeNotEvent`.

### 4. Event web pages without feeds

Venue and department pages such as Krannert Center, State Farm Center, Campus Recreation, the Illini Union, and department event pages. Fetch the page, strip it to its main text, and ask Claude for every event on it. Re-run daily at most, skip pages whose content hash hasn't changed, respect `robots.txt` and each site's terms, and prefer an iCal or RSS link whenever a site has one (check first: many campus pages embed the calendars.illinois.edu feed).

### 5. OneIllinois (student organization events)

[one.illinois.edu](https://one.illinois.edu) is where most RSOs post events, but it requires a NetID login, so **don't scrape it**. Ask OneIllinois administration (one@illinois.edu) whether they offer a public feed or export, or invite clubs to post on Illi-Knows directly as organizers.

## Extraction with Claude

- **Model:** `claude-opus-5-5`, with `output_config={"effort": "low"}` (extraction is a simple task, and low effort keeps it fast and cheap). Cheaper models exist, such as Claude Haiku 5.5 at a fraction of the price. Switching is your call: compare them on the eval set below first.
- **Structured output:** `client.messages.parse(..., output_format=ExtractedEvents)` with a Pydantic model, so the response always validates.
- **Batch API** for anything not urgent (nightly runs over many flyers or emails): half the price, results usually within an hour.
- **Prompt caching:** keep the instructions and the category list in a fixed system prompt, so repeated calls reuse it.
- **Rough cost** at Opus 5.5 prices ($4 / $20 per million tokens): a flyer image is about 1,500 input tokens plus about 400 output tokens, so about 1.4 cents per flyer, or about 0.7 cents with the Batch API. 1,000 flyers a semester is under $10.

```python
from datetime import date
from typing import Literal
import anthropic
from pydantic import BaseModel

class ExtractedEvent(BaseModel):
    title: str
    description: str
    category: Literal["Music", "Food", "Sports", "Career", "Arts"]
    date: str                 # YYYY-MM-DD, as printed (year inferred if missing)
    start_time: str | None    # HH:MM 24-hour, local campus time
    end_time: str | None
    location: str | None      # as written: "Union courtyard", "Siebel 1404"
    host_name: str | None
    is_free: bool
    price_cents: int | None
    year_was_guessed: bool
    maybe_not_event: bool

class ExtractedEvents(BaseModel):
    events: list[ExtractedEvent]

SYSTEM = """You read event announcements for the University of Illinois Urbana-Champaign campus
(flyers, Instagram posts, emails, web pages) and list every event in them.
Copy dates, times, and places as written; don't invent details that aren't there.
Categories: Music, Food, Sports, Career, Arts. Pick the closest one.
If the year isn't shown, use the next occurrence after today and set year_was_guessed.
If it isn't an event people can attend (an ad, a sublease, a job post), set maybe_not_event."""

client = anthropic.Anthropic()

def extract_from_image(image_b64: str, media_type: str, caption: str = "") -> ExtractedEvents:
    response = client.messages.parse(
        model="claude-opus-5-5",
        max_tokens=4000,
        output_config={"effort": "low"},
        system=[{"type": "text", "text": SYSTEM, "cache_control": {"type": "ephemeral"}}],
        messages=[{
            "role": "user",
            "content": [
                {"type": "image", "source": {"type": "base64", "media_type": media_type, "data": image_b64}},
                {"type": "text", "text": f"Today is {date.today().isoformat()}.\nPost caption: {caption or '(none)'}"},
            ],
        }],
        output_format=ExtractedEvents,
    )
    if response.stop_reason == "refusal":
        return ExtractedEvents(events=[])
    return response.parsed_output
```

### Check quality with a small eval set

Before trusting it, collect about 30 real items: 15 flyers, 10 emails, 5 web pages, including a few that aren't events. Write down the correct answers by hand and score field by field (date, time, place, title). Rerun this whenever the prompt or model changes. It's also how to judge whether a cheaper model is good enough.

## Where it runs

- **Code:** an `extractor/` folder in this repository, managed with `uv` (`pyproject.toml`), checked with `ruff` and `pytest`. Tests use saved sample files, never live sites.
- **Settings:** environment variables `ILLI_KNOWS_API`, `INGEST_API_KEY`, `ANTHROPIC_API_KEY`, plus the inbox credentials. Never commit them.
- **Schedule:** a GitHub Actions workflow a few times a day (exact timing doesn't matter for ingestion), plus `python -m extractor run` by hand before a demo.

## Sprints

| # | Scope | Done when |
|---|---|---|
| E1 | Skeleton (`RawItem`, state file, ingest client, `run` command) + campus calendar with filters | Real campus events appear in the review queue |
| E2 | Flyer folder + Claude vision extraction + eval set of 15 flyers | A dropped screenshot shows up in review with the right date and place |
| E3 | Email inbox (IMAP), multi-event emails, attachments | A forwarded newsletter becomes several listings |
| E4 | Two or three venue or department pages | Krannert or Campus Rec events arrive daily without duplicates |
| E5 | Instagram business discovery, or "Submit a flyer" in the app | Club posts arrive without anyone saving screenshots |

## API follow-ups this will need

- **Trusted sources:** let an admin mark a source (the campus calendar) as trusted, so its unflagged listings publish without manual review, or add "Approve all from this source" to the review queue. Otherwise the calendar alone floods the queue.
- **More categories:** the five categories (Music, Food, Sports, Career, Arts) don't fit lectures, workshops, or socials well. Consider adding Talks, Workshops, and Social before ingesting at scale.
- **Flyer as cover image:** keep the flyer image and show it on the event page instead of the generated pattern. Needs image storage.
- **Recurring events:** "Every Tuesday" posts should become one listing per date, or a recurrence rule.

## More ideas

- Spot the same flyer posted twice with a perceptual image hash, and skip it before paying for extraction.
- Have Claude return a confidence per field and flag low-confidence dates for reviewers.
- A GroupMe or Discord bot that clubs add to their chats, which forwards event announcements to the inbox.
- Weekly "what's new" digest email built from published events, as a reason for students to sign up.
- Track which source produced each published event, and spend effort on the sources that actually produce events people attend.
