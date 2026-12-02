# Event extractor plan (Python)

How Illi-Knows fills its review queue automatically: a Python program reads the OneIllinois and campus calendar feeds, Instagram flyers, and event emails, turns each into event listings, and sends them to the API. It is a separate part of the project from the TypeScript app, and it never writes to MongoDB. Everything goes through `POST /api/ingest/listings` (see [ingestion-contract.md](ingestion-contract.md)), so every listing lands in the admin review queue first.

## The flow

Every source goes through the same five steps. Only step 1 differs per source.

```
1. Fetch        calendar feed / flyer image / email
2. Normalize    → RawItem { source, external_id, text, images[], url, fetched_at }
3. Skip seen    content hash already processed? stop here
4. Extract      feeds: plain parsing + category table · flyers and emails: Lumen model, fixed JSON format
5. Send         POST /api/ingest/listings in batches of ≤200, log the results
```

- **RawItem** is the common shape: whatever the source, the rest of the pipeline sees text plus optional images plus a stable id.
- **Skip seen** matters once a source costs money to read (flyers and emails, from E3): keep a small state file (SQLite or JSON) of content hashes so the model never reads the same item twice. The feeds (E1) don't need it: parsing is free, and the API's `externalId` rule means a re-send only updates a listing that's still waiting for review.
- **Extract** returns zero, one, or many events per item: a newsletter email can hold ten events, and a sublease post holds none.
- **Send** reads the API's per-listing results (`created`, `updated`, `unchanged`, `invalid`) and logs the invalid ones with their errors.

### Rules the code enforces (not the model)

- **Time zones.** The model returns local date and time strings (`2026-12-04`, `19:00`) exactly as written. Code turns them into ISO 8601 with `zoneinfo.ZoneInfo("America/Chicago")`, which gets daylight saving right. Don't let the model compute offsets.
- **Missing years.** Flyers rarely print the year. Put today's date in the prompt and ask for the next occurrence. Set `dateFromImage: true` on **every** listing read from an image, whatever the model says: in testing, the model reported `year_was_guessed: false` for a flyer that showed no year.
- **Stable ids.** `externalId` must be the same every time the same event is read:

  | Source | externalId |
  |---|---|
  | OneIllinois, campus calendar | the iCal `UID` (unique per occurrence, so each date of a weekly event is its own listing) |
  | Instagram post | the post's shortcode, plus `#n` if it lists several events |
  | Email | the `Message-ID` header plus `#n` |
  | Web page | hash of page URL + event title + date |
  | Flyer photo | hash of the image file |

- **Sanity checks before sending:** end after start, start not more than a year away, category in the allowed list, title not empty. Anything that fails goes to the log instead of the API.

## Where events come from

| # | Source | How events get in | AI? | Locations |
|---|---|---|---|---|
| 1 | **Organizers on Illi-Knows** | Club members post through Manage events (built) | No | Yes, from the place list |
| 2 | **OneIllinois feed** | Public iCal feed, read daily, filtered | No | Mostly hidden; see below |
| 3 | **Campus calendar** | Public iCal feed, read daily, filtered | No | Yes |
| 4 | **Instagram flyers** | Screenshots in a flyer folder, read by Lumen | Yes | Usually, as printed |
| 5 | **Emails** | A project inbox clubs and newsletters send to, read by Lumen | Yes | Usually |

Sources 2 and 3 give the most events for the least work and come first. Sources 4 and 5 fill the gaps: clubs that only post on Instagram, and newsletter-only events. Organizers (1) need no extractor, and everything from 2–5 goes through the review queue.

### 1. Organizers

Already built: Manage events, the review queue, and optional door check-in. The extractor doesn't touch it. Inviting club officers to post here directly is the best way to get complete listings with real locations.

### 2. OneIllinois feed (no AI needed)

OneIllinois (running on CampusGroups) publishes every public student-organization event as an iCal feed, no sign-in needed:

```
https://one.illinois.edu/ical/urbanachampaign/ical_urbanachampaign.ics
```

Checked on 2026-12-01 (7.4 MB):

| | |
|---|---|
| Events in the file | 8,196, from Sep 2026 to May 2027 |
| Upcoming | 1,578, from 334 organizations; 991 in the next 14 days |
| Each event has | a unique `UID`, title, description, start and end **with time zone**, organization name (`ORGANIZER;CN=`), categories, and a link to its OneIllinois page |
| Location | **hidden for 1,540 of the 1,578 upcoming events** ("Sign in to download the location") |
| Refresh | the feed says `X-PUBLISHED-TTL:PT1H`; read it at most once a day |

**Filters** (most events are internal): keep the next 60 days (14 at first; widened on 2026-12-01 once "Approve all" existed), then skip

- the category `Meeting` or `Training`;
- titles containing meeting(s), practice, rehearsal, exec, e-board, office hours, GBM, general body, committee, tryout, advising, weekly, or "(COPY)".

On the 2026-12-01 file this kept **310 listings** out of 991 (225 distinct events; weekly ones repeat once per date).

**Clean-up:**
- Ignore category values that are just the club's name in capitals (`BALLETFOLKLORICOMITOTIANI`).
- The few visible locations end with the OneIllinois office address (", OneIllinois Administration, 1401 West Green Street, …"); strip that part. "TBD" and "-" mean no location.
- Use the organization name as `hostName`, and the event's OneIllinois link as `url`.

**Hidden locations.** Clubs chose to show locations only to signed-in students, so the extractor must **not** fetch them with anyone's NetID session (that would publish what clubs hid, break the university's and the platform's terms, and expose the person's whole session). Instead:
- Send these listings without a location, with the event's OneIllinois link. The API follow-up "location on the source page" below shows "Location on OneIllinois" with that link instead of flagging the listing.
- Email the OneIllinois administrators (one@illinois.edu, Student Engagement) to ask whether locations of public events could be included, or whether Illi-Knows may show them to signed-in illinois.edu users.

### 3. Campus calendar (no AI needed)

The university's master calendar has a public iCal feed. The "General Events" calendar had 1,289 events on 2026-11-30 (1,254 on 2026-12-01; 169 in the next 14 days), with ids, real locations, categories, and links:

```
https://calendars.illinois.edu/icalGmail/7.ics?hourOffset=0&timeZone=America%2FChicago
```

- Found from the calendar's "add to calendar" export page: [calendars.illinois.edu/list/7](https://calendars.illinois.edu/list/7) → [export](https://calendars.illinois.edu/export/7). Department calendars have their own numbers (e.g. [calendars.illinois.edu/list/8197](https://calendars.illinois.edu/list/8197)) and the same export links. Use the list of [calendars included in General Events](https://calendars.illinois.edu/includedCalendars/7) to pick extra ones.
- Parse with the `icalendar` package. `DTSTART` has no time zone in this feed: treat it as `America/Chicago`.
- **Filters:** next 14 days; skip the categories `Meeting`, `Webinar`, and `Other` unless the title looks student-facing; skip exhibitions that run for weeks (30 of the 169 are exhibitions), "Office Hours", and "Deadline".
- Some events appear in both feeds. The API's duplicate check flags them, and the reviewer keeps the one with the location.

### 3b. Grainger seminars (no AI needed, added 2026-12-01)

The engineering speaker series page, [grainger.illinois.edu/calendars/seminars](https://grainger.illinois.edu/calendars/seminars), is campus calendar 2995, with the same feed format as General Events:

```
https://calendars.illinois.edu/icalGmail/2995.ics?hourOffset=0&timeZone=America%2FChicago
```

It had 58 upcoming events, none of them in General Events, almost all "Seminar/Symposium" or "Lecture" (→ Talks). PhD final exams, prelims and defenses ("Final Exam: Jane Doe") are skipped: on Discover they read like class exams and name individual students. That left 22 seminars for the next two weeks. Other department calendars can be added the same way, as a few lines in `extractor/sources/`.

### 4. Instagram flyers

Simplest legitimate flow, which works on day one: **a flyer folder.** Team members drop images into a shared folder (Google Drive, or `extractor/inbox/` while developing): Instagram screenshots, photos of posters around the Union and Grainger, saved flyers. The extractor reads every new image with the Lumen vision model, sends the listings with `dateFromImage: true`, and moves the file to `done/`.

Later options:
- **"Submit a flyer" in the app:** a student uploads a photo on the website; the API stores it and the extractor (or the API itself) reads it. Needs image storage, for example Firebase Storage.
- **Instagram Graph API, "business discovery":** with our own Instagram *business* account and a Meta developer app, it can read recent public posts (caption, image URL, timestamp, link) of other business and creator accounts, which many clubs use. Check Meta's current permission and app-review requirements before building this.
- **Don't scrape Instagram** with a logged-in browser or a scraping library: it breaks Instagram's terms, gets accounts blocked, and breaks often.

### 5. Email

Create one inbox for the project (for example a Gmail account) and:
- **Subscribe it** to department newsletters and RSO mailing lists. Ask the list owners first.
- **Advertise it** ("forward any event email to …") so students and clubs can forward announcements, including the event emails OneIllinois sends club members.

The extractor reads new mail over IMAP (Gmail app password) or the Gmail API, sends the email body to the model, and also reads image or PDF attachments (flyers). One email usually means several events. Ads and personal mail come back as zero events, or as `maybeNotEvent`.

### Later: venue pages without feeds

Krannert Center, State Farm Center, Campus Recreation, and department pages. Many already appear in the campus calendar, so check that first. For the rest: fetch the page, strip it to its main text, and ask the model for every event on it. Re-run daily at most, skip pages whose content hash hasn't changed, respect `robots.txt` and each site's terms, and prefer an iCal or RSS link whenever a site has one.

## Categories and the free-food tag

Illi-Knows has ten categories (in [`shared/src/constants.ts`](../shared/src/constants.ts)): Music, Arts (shown as "Arts & Performance"), Sports ("Sports & Fitness"), Career, Talks ("Talks & Academic"), Workshops, Social, Culture, Faith, and Service. Food isn't a category: `freeFood: true` is a tag that works with any category.

**The feeds use a lookup table, not AI.** When an event has several categories, take the first match in this order: Faith, Service, Culture, Music, Arts, Sports, Career, Workshops, Talks, Social.

| Ours | OneIllinois categories | Campus calendar categories |
|---|---|---|
| Music | Music, A Cappella, K-Pop | Performance with "concert", "recital", or "ensemble" in the title |
| Arts | Dance, Performance, Art, Film, Movies, Creative, Writing, Poetry | Performance, Exhibition |
| Sports | Athletic/Sports, Wellness, Health | Athletics (DIA), Health/Fitness |
| Career | Business, Professional Development, Professional, Corporate Presentation, Networking | Professional Development, Informational with "career" or "recruit" in the title |
| Talks | Academic, Lecture, Educational/Awareness, Presentation, Science, STEM | Lecture, Seminar/Symposium |
| Workshops | Workshop, Craft | Conference/Workshop |
| Social | Social, Community | Social/Informal Event, Reception/Open House, Festival/Celebration |
| Culture | Cultural, Culture | Religious/Cultural, unless it's a Faith one |
| Faith | Spiritual, Bible Study, Religion, Jewish, CRU | Religious/Cultural with worship, prayer, mass, service, or Bible in the title |
| Service | Community Service, Volunteering, Volunteer Opportunities, Fundraiser | Community Service |

On the filtered OneIllinois events of 2026-12-01, the table placed **212 of 225** (94%). Only the leftovers go to the model, with the title and description as text (no image), which costs almost nothing.

**Free food:** feeds rarely say it in a structured way. Set `freeFood` when the title or description mentions free food, pizza, dinner, lunch, snacks provided, or refreshments (only 4 of the 225 did, so reviewers will add most tags by hand). For flyers and emails, the model sets `free_food`.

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

Before trusting it, collect about 30 real items: 20 flyers and 10 emails, including a few that aren't events and a few with food. Write down the correct answers by hand and score field by field (date, time, place, title). Rerun this whenever the prompt or model changes. It's also how to judge whether `qwen3.8-flash` is good enough, or whether reasoning needs to be on.

## Where it runs

- **Code:** the [`extractor/`](../extractor/README.md) folder: a Python package (`pyproject.toml`, Python 3.9+, only dependency `icalendar`), checked with `ruff` and `pytest` in CI on Python 3.10 and 3.13. Tests build small feeds in code and never download anything.
- **Settings:** environment variables `ILLI_KNOWS_API`, `INGEST_API_KEY`, `LUMEN_API_KEY`, optionally `EXTRACTOR_MODEL`, plus the inbox credentials. Never commit them. Locally they live in `extractor/.env` (ignored by git); for scheduled runs they are GitHub Actions secrets (`LUMEN_API_KEY` is already set).
- **Schedule:** the `Extractor` GitHub Actions workflow, run by hand for now (Actions → Extractor → Run workflow; a dry run unless unticked). Add a daily schedule after E2's "approve all from a source", or the daily listings will pile up. `python -m extractor run` works locally too.

## Sprints

| # | Scope | Done when |
|---|---|---|
| E1 ✓ | Skeleton (listing format, ingest client, `run` command) + OneIllinois and campus calendar feeds with filters, category table, and clean-up | About 300 real club and campus events for the next two weeks appear in the review queue, sorted into our categories |
| E2 ✓ | API: "location on the source page" and "approve all from a source" (Review → By source) | OneIllinois events show "Location on OneIllinois", and an admin can approve a day's feed in one step |
| E3 ✓ | Flyer folder + Lumen vision extraction + eval set (3 samples so far; grow to 20 real flyers) | A dropped Instagram screenshot shows up in review with the right date, place, category, and free-food tag |
| E4 | Email inbox (IMAP), multi-event emails, attachments | A forwarded newsletter becomes several listings |
| E5 | "Submit a flyer" in the app, or Instagram business discovery; venue pages if still needed | Club posts arrive without anyone saving screenshots |

### Window: 60 days

Since 2026-12-01 the extractor looks 60 days ahead (`--days`). With that day's feeds: 346 OneIllinois, 155 campus calendar and 24 Grainger listings (14 days gave 308, 97 and 22; finals and winter break keep the difference small). Through May, OneIllinois alone would be about 500. The limit stays because approved events don't take later changes from the source.

### E1 result (2026-12-01)

Run against the local API with the live feeds:

| | OneIllinois | Campus calendar |
|---|---|---|
| Read | 8,196 | 1,256 |
| In the next 14 days | 985 | 156 with a start time (210 all-day entries skipped, mostly games) |
| Skipped as not student events | 676 (416 meeting or training category, 260 by title) | 59 (37 exhibitions, meetings or webinars; 14 office hours, deadlines, term dates, staff-only or cancelled; 8 away games) |
| **Sent** | **309** | **97** |
| Category from the table / from title words | 296 / 13 | 86 / 11 |
| Free food | 4 | 6 |
| Flagged `location_missing` by the API | 301 (hidden by OneIllinois) | 48 (place names the API's building list doesn't know) |

What came up while building it:
- **Away games** ("Illini Women's Basketball at Wisconsin", "Dallas, Texas") and **staff-only sessions** are in the campus feed, so both are skipped.
- **The campus feed's `ORGANIZER` is a staff email.** It's never sent.
- **Two API bugs, fixed:** re-sending a listing whose location doesn't match a building crashed (MongoDB "conflict at 'location'"), and a room description over 120 characters failed the whole batch. Now one bad listing is reported as `invalid` and the rest still go through.
- **The API logged the `X-Api-Key` header.** Keys and sign-in tokens are now redacted from request logs. Rotate `INGEST_API_KEY` on Render if the logs were ever shared.
- 48 campus locations didn't match a building. Adding aliases for the most common ones to the API's place list would put many of them on the map.

### E3 result (2026-12-01)

The `flyers` source reads `extractor/inbox/` (one subfolder per Instagram account, optional `.txt` caption with the post's link) with `qwen3.8-27b` on Lumen, reasoning off, JSON held to the schema. Images over 1,600 px are shrunk first. Listings are always flagged `dateFromImage`; images move to `inbox/done/` once the API accepts them. `python -m extractor eval` scores the model field by field; on the three sample flyers it got every field right, and a sublease ad came back as no event or as an event without a time (skipped). Real flyers still need to be added to the set.

## API follow-ups this will need

- **Location on the source page (built):** events with no location whose link is an OneIllinois page show "Location on OneIllinois" on cards, and a link on the event page. The extractor sends `locationAtSource: true` for hidden locations, so they aren't flagged `location_missing`. These events stay off the map.
- **Approve all from a source (built):** Review → By source lists each feed with what's waiting and what's ready, and publishes the ready ones in one step after a confirmation, with Undo. Held back: possible duplicates, dates read from images, "may not be an event", starts in the past, and events already over. A missing location doesn't hold a listing back. Later: mark a feed as trusted so this happens on its own after each run.
- **Flyer as cover image:** keep the flyer image and show it on the event page instead of the generated pattern. Needs image storage.
- **Recurring events:** feeds already send one listing per date. For flyers, "every Tuesday" should become one listing per date, or a recurrence rule.

## More ideas

- Spot the same flyer posted twice with a perceptual image hash, and skip it before paying for extraction.
- Have the model return a confidence per field and flag low-confidence dates for reviewers.
- A GroupMe or Discord bot that clubs add to their chats, which forwards event announcements to the inbox.
- Weekly "what's new" digest email built from published events, as a reason for students to sign up.
- Track which source produced each published event, and spend effort on the sources that actually produce events people attend.
