# Game Journaling

A game design journal and game-mechanics wiki. Games and mechanics are written as interlinked
markdown, game metadata and cover art come from the IGDB API, and the
whole thing is published at **[wiki.duckenclaw.eu](https://wiki.duckenclaw.eu)**.

This repository is the site's code. The pages are in
**[duckenclaw/game-wiki](https://github.com/duckenclaw/game-wiki)**, where anyone can propose changes:
see its [contributing guide](https://github.com/duckenclaw/game-wiki/blob/main/CONTRIBUTING.md).

- `/u/sen`: every game played, being played, owned or planned, with filters
- `/games/:slug`: a game's details, review and the mechanics written up for it
- `/games/:slug/:name`: an enemy, boss or obstacle of that game, and the mechanics it uses
- `/mechanics` and `/mechanics/:slug`: a mechanic's definition and how each game uses it
- `/graph`: every page and how they link, as a graph with filters, adjustable forces and a side panel
- `/admin`: owner-only page to add games, edit the game list and create mechanic and entity pages
- `/edit/…`: owner-only editor for game, mechanic and enemy pages, with a live preview

## How it fits together

```
pull request / git push ──▶ game-wiki (lib/) ──push webhook──▶ server pulls lib/ → sync → Postgres
                                ▲                                                          │
             /admin commits ────┘                               React Router app (SSR) ◀───┘
IGDB / BoardGameGeek ──▶ generators ──▶ lib/games/*.md
```

Markdown in the `lib/` folder of the pages repo is the source of truth for pages: every sync makes the database match it. The
game list (status, platform, review, notes) belongs to the site and exists only in Postgres. Content
changes don't redeploy the app: a push to GitHub triggers a webhook, the server downloads
`lib/` and syncs in a few seconds. The schema is already multi-user (statuses live in per-user
`library_entries`, write-ups have an `author_id`), so accounts and in-browser editing can come
later without reshaping data.

## Setup

```bash
git clone https://github.com/duckenclaw/game-wiki ../game-wiki   # the pages
npm install
cp .env.example .env          # Twitch/IGDB credentials, BGG token, DATABASE_URL, CONTENT_DIR
docker compose up -d          # local Postgres on :5432
npm run db:migrate
npm run sync
npm run dev                   # http://localhost:5173
```

## Writing

How to write each kind of page is in the
[contributing guide](https://github.com/duckenclaw/game-wiki/blob/main/CONTRIBUTING.md). Paths
below are in the pages repo. All commands here work on the clone that `CONTENT_DIR` points at, so
commit and push there afterwards. `npm run new:mechanic "Horse Riding"` starts a mechanic from the
template. If a mechanic file and a game file both have a note for the same pair, the mechanic file's
wins (sync warns).

### Games

`# Gameplay` and `# Synopsis` are the IGDB summary.

Nothing personal goes in these files: status, platform, review and notes are edited on the site (see
[Game list](#game-list)).

| Field | Description |
|---|---|
| `title` | Display title from IGDB (the filename loses punctuation) |
| `igdb-id`, `cover` | IGDB game id and cover `image_id` |
| `steam-id`, `steam-tags` | Steam app id (or a list, when editions share the page) and the tags players use in the store, most used first |
| `bgg-id`, `image`, `designers` | Tabletop games: BoardGameGeek id (may be empty), image URL, designer names |
| `engine`, `release`, `release-precision`, `release-human` | |
| `game-genre`, `game-modes`, `game-genre-tags`, `player-perspective` | lists |
| `developer`, `publisher`, `director` | `"[[Wiki-Links]]"` to studio/publisher/designer files |

### Renaming a page

Rename the file and list its old name, so links and lists follow it and the old address redirects:

```yaml
former-names: [Neva-2024]
```

This works for games, mechanics and entities.

### The check

`npm run check` tests the pages the way pull requests to the pages repo are tested: headers, folders,
file names, duplicate ids, HTML and scripts, personal fields, and links to files outside the repo.
With `-- <pages> --base <older copy>` it also fails when a page disappears without `former-names`.
On GitHub it runs from this repo's `main` (see `.github/workflows/check.yml` in the pages repo), so
changing `src/content/check.ts` changes what contributors see.

Sync is more forgiving, so one bad file never breaks the site.

### What sync protects

- A file it can't read (a typo in the header, or a header that isn't YAML) keeps its last good
  version on the site; the problem shows up under Errors in `/admin`.
- A game on anyone's list is never removed, and sync never touches a list. To delete a game, take it
  off the list first.
- Removing more than 20 pages in one go is refused until you allow it, with the checkbox in `/admin`
  or `npm run sync -- --allow-deletions`. The checkbox appears after a sync was refused.

## Editing from anywhere

### On the site

Signed in, every game, mechanic and enemy page has **Edit** at the top, and a mechanic without a page has
**Write it**. Details are a form, the text is markdown with a live preview, and `[[` suggests pages to
link to. What saving does depends on [who you are](#people): it publishes the page, or it sends a
[proposal](#proposals).

On a phone the editor fills the screen, with tabs for the text, the preview and the details. Unsaved
text is kept in the browser until you save or discard it, so a closed tab or a lost connection
doesn't lose it.

Saving runs [the check](#the-check), then commits to the pages repo. Only the lines you changed are
rewritten. If someone else changed the page in the meantime, nothing is saved: you see their version and
decide. Renaming, deleting and the fields that aren't in the form are still done in the file.

### Proposals

An edit by somebody new becomes a pull request on the pages repo, made by the wiki's GitHub App and
credited to them. They can follow, change or withdraw it under **Contribute**, and have five waiting at
once. **Contribute** is also where they start a page for a new mechanic.

**Review** in `/admin` lists what is waiting. A proposal shows what changes and the page as it would look:

- **Publish** merges exactly the version on the screen. It is refused if the proposal or the page changed
  since, or if the check finds a mistake.
- **Edit** lets you fix something first, and brings a proposal up to date when the page has moved on.
- **Send back** asks for a change, or declines with a reason. The message is also posted on GitHub.

You can do the same on GitHub; the site notices. Pull requests that people make on GitHub themselves are
linked from the queue and handled there.

### People

**People** in `/admin` lists everyone who has signed in, with their role:

| Role | Can |
|---|---|
| New | send proposals; everyone starts here |
| Trusted | publish edits directly |
| Maintainer | also review, and use `/admin` |
| Blocked | read |

Only the owner chooses maintainers, and only the owner sees the pages for the game list and Steam.

### Files

Click **Edit on GitHub** at the bottom of a page, or clone the pages repo and use any editor. Each push
to its `main` reaches the site through the webhook, usually within seconds.

### Game list

Logged in, every game page has a status menu and an **Edit review and notes** link. Picking a status
puts the game on the list.

The list can't be rebuilt from Git, so keep backups:

- Turn on scheduled backups for the Postgres service on Railway (its *Backups* tab).
- Download the list from `/admin` now and then: markdown to read, JSON to restore with
  `npm run list:restore -- game-list.json`. Entries in the file replace the ones in the database;
  others stay.

### Importing from Steam

Needs `STEAM_API_KEY` and `STEAM_ID` (the 17-digit id of your profile, whose *Game details* must be
public). Run it again whenever you like; it adds what is new and updates your hours.

1. `npm run steam:pages` creates pages for the games in your library and wishlist, and fills in
   `steam-id` and `steam-tags` on every game page. `-- --dry-run` only shows what it would do. Commit
   and push the pages repo.
2. **Refresh from Steam** in `/admin` puts them on the list with the hours you played: the library as
   Owned, or Played from 2 hours on, and the wishlist as Backlog. It shows the changes first. Games
   already on the list keep their status, except that a Backlog game you now own becomes Owned or
   Played. Owned games with 2 hours or more only become Played if you tick the box.

Games are matched by the Steam id IGDB has for them, never by name. Games IGDB doesn't know and DLC are
skipped. An edition ("Definitive", "Redux", "Remastered") joins the original's page if there is one. To
attach an app to a page yourself, write its `steam-id` in the file. To leave games out, put their app ids
in `STEAM_SKIP`, separated by commas.

### Release calendar

**Release calendar** in `/admin` keeps a Google calendar of the backlog games that aren't out yet: an all-day
event for each, with the date from IGDB. When only a month, quarter or year is known, the title says so. It
updates by itself when the list changes on the site, and the page shows and makes any other changes, such as
a game that was delayed. Events you delete in Google Calendar stay deleted unless you ask for them back, and
events the wiki didn't make are never touched. The rules are in
[docs/admin-redesign.md](docs/admin-redesign.md#release-calendar).

It needs `CALENDAR_ID` and `GOOGLE_SERVICE_ACCOUNT_KEY`. The calendar's secret iCal address can't be used,
because it is read-only.

1. In the [Google Cloud console](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com),
   pick or create a project and enable the **Google Calendar API**.
2. Under *IAM & Admin → Service accounts*, create one without any roles, then *Keys → Add key → JSON*.
3. In Google Calendar, open the calendar's *Settings and sharing* and share it with the service account's email
   address, with **Make changes to events**. The calendar's ID is under *Integrate calendar*.
4. Set the two variables; the key is the text of the JSON file. Then delete the file.

`npm run calendar` is separate: it adds releases to Apple Calendar on a Mac.

### Admin page

`/admin`, for maintainers, or with `ADMIN_PASSWORD` (it needs `SESSION_SECRET` either way):

- **Add game**: search IGDB or BoardGameGeek, pick a result, set status and platform. It
  writes the game, studio and publisher files and puts the game on the list. Using an existing
  name refreshes that game, sets its status and platform, and keeps its review and notes.
- **New mechanic** and **New enemy / obstacle**: create files from the templates.
- **Review** and **People**, see [above](#proposals).
- **Overview**: what needs attention, upcoming releases, backups of the list, the last sync with **Pull & sync now**,
  and which services still miss a variable.

With GitHub configured, every change is one commit on `main` and the site updates right away. Without it (local dev), files are written to
`CONTENT_DIR` directly.

## Finding the right game

IGDB search is fuzzy ("No More Heroes 2" also finds Guitar Hero II), so lookups combine a full-text
and a prefix query, drop DLC, packs, bundles and mods, and rank by name match and then rating
count. A match is only taken automatically when it clearly wins; otherwise you get a picker
(or, with `--auto`, a list to go through later). When a game's file turns out to have been
generated from a different game, the backfill prints a `generate:single … --igdb-id` command;
regenerating replaces only the header, `# Gameplay` and `# Synopsis`, and keeps every other section.

Tabletop games use the same ranking against BoardGameGeek (board games and RPG books), using
BGG's rating counts. BGG's XML API needs an application token in `BGG_TOKEN`
(register at <https://boardgamegeek.com/applications>), and its terms ask for a
"Powered by BGG" credit, which is in the footer.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Web app (React Router, SSR) |
| `npm run sync` | Load `lib/` into Postgres; prints changes and broken links |
| `npm run refresh` | Pull `lib/` from GitHub (if configured) and sync, as at boot |
| `npm run db:generate` / `db:migrate` | Create / apply Drizzle migrations after editing `src/db/schema.ts` |
| `npm run generate:single "Name"` | One game, with a picker (`--igdb-id 123` to skip it) |
| `npm run backfill:igdb` | Add `title`/`igdb-id`/`cover` to older files (`-- --auto` for clear matches only) |
| `npm run backfill:time` | Add `approximate-time` (hours, main story + sides, from IGDB time to beat) to games that lack it (`-- --force` refreshes all) |
| `npm run generate:tabletop` | Board games and TTRPGs from BoardGameGeek: fills in every file with an empty `bgg-id`; `-- "Name" --bgg-id 123` for one |
| `npm run new:mechanic "Name"` | New mechanic file from the template |
| `npm run steam:pages` | Pages and tags for a Steam library and wishlist |
| `npm run calendar` | Add upcoming releases to Apple Calendar |
| `npm run check` | Check the pages as pull requests are checked |
| `npm test` | Tests for sync, the check, page headers, saving and the game list; needs no database |
| `npm run list:restore -- file.json` | Put back a game list exported from `/admin` |
| `npm run typecheck` | Route typegen + `tsc` |

## Deployment (Railway)

The service settings live in `.railway/railway.ts` (Railway Infrastructure as Code): build with
`npm run build`, run `db:migrate` before each deploy, and serve `npm start`, which pulls `lib/`
from GitHub and syncs before starting the server (health-checked at `/healthz`). `watchPatterns`
limits rebuilds to code changes.

Railway doesn't read this file on deploy. After editing it, preview and apply the change:

```bash
railway config plan
railway config apply
```

Service variables:

| Variable | Value |
|---|---|
| `DATABASE_URL` | from the Postgres plugin |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` | the App that commits to the pages repo, see below |
| `GITHUB_TOKEN` | only without the App: fine-grained token for the pages repo, *Contents* read and write. No proposals then |
| `GITHUB_REPO`, `GITHUB_BRANCH` | `duckenclaw/game-wiki`, `main` |
| `GITHUB_WEBHOOK_SECRET` | random string, the same as in the webhook below |
| `CONTENT_DIR` | `/tmp/content` |
| `SESSION_SECRET` | signs the login cookies (`openssl rand -hex 32`) |
| `ADMIN_PASSWORD` | password login for `/admin` |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | for signing in with GitHub, see below |
| `WIKI_OWNER_GITHUB_ID` | the GitHub account number that signs in as the owner: `51297941` |
| `SITE_URL` | optional, default `https://wiki.duckenclaw.eu` |
| `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`, `BGG_TOKEN` | for adding games from `/admin`; the Twitch pair also for the release calendar |
| `STEAM_API_KEY`, `STEAM_ID` | only for *Refresh from Steam* in `/admin` |
| `CALENDAR_ID`, `GOOGLE_SERVICE_ACCOUNT_KEY` | only for the [release calendar](#release-calendar) |
| `STEAM_SKIP` | optional, Steam app ids to leave out of the import, separated by commas |
| `WIKI_OWNER` | optional, default `sen` |

Webhook: in the pages repo on GitHub, *Settings → Webhooks → Add webhook*. Payload URL
`https://wiki.duckenclaw.eu/hooks/github`, content type `application/json`, the secret above,
*Let me select individual events*: **Pushes** and **Pull requests**.

### The GitHub App

One GitHub App does two things: people sign in through it, which only tells the site who they are, and it
commits to the pages repo. Each part is off and hidden until its variables are set. To register the app,
go to GitHub *Settings → Developer settings → GitHub Apps → New GitHub App*:

- **Homepage URL**: `https://wiki.duckenclaw.eu`
- **Callback URL**: `https://wiki.duckenclaw.eu/auth/callback/github`, and with *Add callback URL*
  also `http://localhost:5173/auth/callback/github` to try it locally. Leave wildcard matching off.
- **Webhook**: untick *Active*
- **Repository permissions**: *Contents* and *Pull requests*, both read and write
- **Where can this GitHub App be installed?**: *Any account*. With *Only on this account*, nobody
  else can sign in.

For signing in, copy the client id, generate a client secret, and set `GITHUB_CLIENT_ID`,
`GITHUB_CLIENT_SECRET` and `WIKI_OWNER_GITHUB_ID`.

For commits and proposals, in this order:

1. *Install App*: on your account, *Only select repositories*, the pages repo.
2. In the pages repo, *Settings → Rules → Rulesets → Protect main → Bypass list*: add the App, *Always*.
   Without this GitHub refuses everything the site publishes, since `main` wants an approved pull request.
3. On the App's page, *Generate a private key*. Set `GITHUB_APP_ID` to the App ID, and
   `GITHUB_APP_PRIVATE_KEY` to the text of the downloaded `.pem` file. Then delete the file.
4. In the pages repo's webhook, add the *Pull requests* event.

Once that works, remove `GITHUB_TOKEN`.

If GitHub can't be reached at boot, the server starts anyway with what is in the database. A sync
never runs against an empty folder.

Domain: in Railway, add the custom domain `wiki.duckenclaw.eu`, then in Namecheap add a
`CNAME` record for host `wiki` pointing at the target Railway shows.

## Licence

Code: [MIT](LICENSE). The pages have
[their own licence](https://github.com/duckenclaw/game-wiki/blob/main/lib/LICENSE.md). The Pixeloid font has its own licence in `public/fonts/OFL.txt`.
