# Admin panel redesign and release calendar

Status: built, 28 December 2026. The calendar needs a Google key before it can run (see
"Google access").

## What is wrong with the panel today

| # | Problem | Fix |
|---|---|---|
| 1 | The dashboard opens with sync counts and a commit id. Edits waiting for review aren't mentioned at all. | Start with what needs attention: waiting edits, sync errors, a failed calendar update. |
| 2 | Adding a game, the most common job, is a link at the bottom that leads to an empty search. | A search box on the overview that goes straight to the results. |
| 3 | The menu is one flat row. It doesn't show where you are, mixes places with "new page" forms, and leaves out Steam. | Two groups: places (with the current one marked and the number waiting on Review) and new pages. |
| 4 | "Allow this sync to remove more than 20 pages" is always one click from the sync button, although it is only for a sync that was refused. | Show it only after a refusal. |
| 5 | A missing key is only noticed when something fails. On Railway, `BGG_TOKEN` is not set, so tabletop search can't work there. | A list of connected services that names each missing variable (owner only). |
| 6 | List backups, Steam and "Create" are bullet lists of links, so everything looks equally important. | Panels by task: upcoming releases, my list, pages, services. |

## The new panel

```
Overview   Review 2   Release calendar   Steam   People        New: Game · Mechanic · Enemy
───────────────────────────────────────────────────────────────────────────────────────────
Needs attention      2 edits are waiting for review
Add a game           [ title            ] [IGDB ▾] [Search]
┌ Upcoming releases ───────┐ ┌ Pages ──────────────────┐
│ next five, last update   │ │ last sync, counts, sync │
│                          │ │ now, warnings           │
└──────────────────────────┘ └─────────────────────────┘
┌ My list ─────────────────┐ ┌ Services ───────────────┐
│ Steam, backups           │ │ connected / what's      │
│                          │ │ missing                 │
└──────────────────────────┘ └─────────────────────────┘
```

On a phone the panels stack and the menu scrolls sideways. Maintainers who aren't the owner see only
Overview, Review, People and the forms for new pages: the list, the calendar and Steam are the owner's.

## Release calendar

**Which games.** Everything in the owner's Backlog that has an IGDB id and isn't out yet. Dates are asked
from IGDB on each update, so a delay moves the event.

**What an event looks like.** An all-day event named after the game, with a link to its page. IGDB stores
"2027" as 31 December 2027, so when only a month, quarter or year is known the title says so:
`Fable (2027, date TBA)`.

**When it runs.** By itself after the list changes on the site (a game added, a new status, a Steam refresh),
and from **Release calendar**, which shows the changes before making them. There is no daily run: a date that
changes on IGDB is picked up by the next update of either kind.

| Situation | Result |
|---|---|
| New unreleased game in the Backlog | event added |
| IGDB changes the date | event moved |
| IGDB no longer has a date | event removed; the game is listed as waiting for a date |
| Bought or played before release | event stays |
| Taken off the list before release | event removed |
| Released | event stays, as history |
| Event deleted by hand in Google Calendar | stays deleted, unless you tick "put back" or add the game to the Backlog again |

**No duplicates.** An event's id is made from the game's IGDB id, so the calendar itself is the record of what
was added. No table and no migration. Events the wiki didn't make are never touched.

**Failures.** Saving a game never waits for Google or fails because of it. The overview shows a failed update.

### Google access

`ICAL_SECRET` is Google's "secret address in iCal format". It is read-only, so it can't add events, and the
wiki doesn't use it. Writing takes a service account, a Google identity for programs:

1. In the Google Cloud console, create a project and enable the **Google Calendar API**.
2. Create a service account (no roles needed) and a JSON key for it.
3. In Google Calendar, share the calendar with the service account's address, with **Make changes to events**.
4. On Railway, set `GOOGLE_SERVICE_ACCOUNT_KEY` to the text of the JSON file, next to `CALENDAR_ID`.

The key only asks for permission to change events, and only reaches calendars shared with it.

## Not included

- A daily run by itself.
- Release dates of tabletop games: BoardGameGeek only has years.
- The Apple Calendar command (`npm run calendar`) stays as it is.
