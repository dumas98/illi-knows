# Flyer eval set

Checks how well the Lumen model reads flyers, field by field, before trusting it with real posts.

```bash
cd extractor
.venv/bin/python -m extractor eval
```

It needs `LUMEN_API_KEY` in `extractor/.env`. Each image costs about 0.0006 Lumen coins.

## What's here

`answers.json` lists each image with what a person reads on it. The three `sample-*` flyers were drawn in code
to get started; replace and add to them with **real** ones until there are about 20:

- Instagram screenshots and poster photos from around campus, saved here as PNG or JPEG
- a mix of clubs, talks, career events and sports, and a few with free food
- a few that aren't events (a sublease, a giveaway): their `events` list is empty
- some without a year, with a time range that crosses midnight, or with several events on one image

```json
{
  "image": "jazz-night.png",
  "caption": "the post's caption, if any",
  "today": "2026-12-01",
  "events": [
    {
      "title": "Jazz Night",
      "date": "2026-12-11",
      "start_time": "19:30",
      "end_time": "21:30",
      "location": "Illini Union, Room 314A",
      "category": "Music",
      "is_free": true,
      "free_food": false
    }
  ]
}
```

- `today` is the date the flyer was posted, so "Friday" and missing years resolve the same way every run.
- Dates are `YYYY-MM-DD`, times 24-hour `HH:MM` (or `null` when the flyer shows none).
- `is_free` means free to attend: selling food at the event doesn't change it. `free_food` means food is given away.
- Titles and locations are matched loosely (most of the words), everything else exactly. Leave a field out to skip scoring it.

Rerun the eval whenever the prompt or the model changes. It's also how to judge whether the cheaper
`qwen3.8-flash` (`EXTRACTOR_MODEL=qwen3.8-flash`) is good enough.
