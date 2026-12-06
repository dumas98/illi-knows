# Event extractor

Reads campus event feeds, filters out what isn't a student event, sorts each event into one of our ten categories, and sends the listings to the Illi-Knows review queue through `POST /api/ingest/listings`. It never writes to the database, and nothing it sends is public until an admin approves it.

The plan and the reasoning behind each rule are in [docs/extractor-plan.md](../docs/extractor-plan.md); the API side is in [docs/ingestion-contract.md](../docs/ingestion-contract.md).

| Source | Module | What it reads |
|---|---|---|
| `oneillinois` | [sources/oneillinois.py](extractor/sources/oneillinois.py) | OneIllinois's public iCal feed of student-organization events |
| `campus` | [sources/campus_calendar.py](extractor/sources/campus_calendar.py) | The university's "General Events" calendar feed |
| `flyers` | [sources/flyers.py](extractor/sources/flyers.py) | Instagram screenshots and flyer photos in `extractor/inbox/`, read by a vision model on Lumen |
| `grainger` | [sources/grainger_seminars.py](extractor/sources/grainger_seminars.py) | Grainger engineering seminars and speaker series ([grainger.illinois.edu/calendars/seminars](https://grainger.illinois.edu/calendars/seminars)), calendar 2995 |

## Set up

Python 3.9 or newer.

```bash
cd extractor
python3 -m venv .venv
.venv/bin/python -m pip install --upgrade pip
.venv/bin/python -m pip install -e '.[dev]'
cp .env.example .env   # then fill in INGEST_API_KEY
```

On Windows, use `python` instead of `python3`, and `.venv\Scripts\` wherever this page says `.venv/bin/`.

`ILLI_KNOWS_API` defaults to `http://localhost:4000`, so a run only reaches the live site when you point it there on purpose.

## Run

```bash
.venv/bin/python -m extractor run --dry-run
```

- `--dry-run` reads and filters but sends nothing. Add `--out listings.json` to see exactly what would be sent.
- `--source oneillinois`, `--source campus` or `--source grainger` runs one source (repeatable).
- `--days 14` looks two weeks ahead instead of the default 60. Once an event is approved, later changes to it at the source aren't picked up, so a much longer window approves events that may still move.
- `--file oneillinois=saved.ics` reads a saved feed instead of downloading it.

Each run prints what it read, what it skipped and why, how categories were chosen, and what the API did with the listings (created, updated, unchanged, invalid, and the flags it raised). Re-running is safe: the API updates listings that are still waiting for review and leaves reviewed ones alone.

On GitHub: **Actions → Extractor → Run workflow** runs it against the live API (a dry run unless you untick it). It needs the `INGEST_API_KEY` repository secret.

## Flyers and Instagram posts

Drop images (PNG, JPEG or WebP) into `extractor/inbox/`, which git ignores:

```
extractor/inbox/
  poster.jpg                 a flyer from anywhere → listed under "Flyer folder"
  poster.txt                 optional: the caption; a first line that's a link becomes the event's link
  @acousticclub/post.png     a post from that Instagram account → listed under @acousticclub
  @acousticclub/post.txt     its caption, with the post's link on the first line
```

Then `.venv/bin/python -m extractor run --source flyers` (or a plain `run`, which includes it). Each image goes to Lumen once (about 0.0006 coins), and after the API accepts its listings it moves to `inbox/done/`, so it's never paid for twice. Images the model couldn't read stay in the inbox for the next run. A dry run reads them but sends and moves nothing.

Every flyer listing is flagged "date read from an image", so "Approve all" leaves them for a person to check. The model's quality is measured with the eval set: see [eval/README.md](eval/README.md) and run `.venv/bin/python -m extractor eval`.

Needs `LUMEN_API_KEY` in `extractor/.env`. Optional: `EXTRACTOR_MODEL` (default `qwen3.8-27b`), `FLYER_DIR` (another inbox folder).

## Check

```bash
.venv/bin/ruff check . && .venv/bin/ruff format --check . && .venv/bin/pytest -q
```

CI runs the same on Python 3.10 and 3.13. Tests build small feeds in code and never download anything.

## Rules worth knowing

- **Locations hidden by OneIllinois stay hidden.** Most OneIllinois events say "Sign in to download the location". The extractor never signs in; those listings carry the event's OneIllinois link instead.
- **No personal data.** The campus calendar's organizer field is a staff member's email, so it isn't sent; the API shows the source name as the host.
- **Times** go out as ISO 8601 in campus time with the right offset (`-06:00` in winter, `-05:00` in summer). All-day campus entries (mostly games without a start time) are skipped.
- **Skipped as not student events:** club meetings, practices, rehearsals, exec and committee sessions, advising, weekly sessions, copies, cancelled events, exhibitions, webinars, office hours, deadlines, term dates, staff-only sessions, away games, and PhD exams and defenses (listed by the student's name).
- **Categories** come from a lookup table of each feed's own categories ([categories.py](extractor/categories.py)), then from words in the title. `freeFood` is set when the title or description mentions free food, pizza, or refreshments.
