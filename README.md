# Game Journaling

A game design journal and game-mechanics wiki. Games and mechanics are written as interlinked
markdown (editable in Obsidian), game metadata and cover art come from the IGDB API, and the
whole thing is published at **[wiki.duckenclaw.eu](https://wiki.duckenclaw.eu)**.

- `/u/sen`: every game played, being played, owned or planned, with filters
- `/games/:slug`: a game's details, review and the mechanics written up for it
- `/games/:slug/:name`: an enemy, boss or obstacle of that game, and the mechanics it uses
- `/mechanics` and `/mechanics/:slug`: a mechanic's definition and how each game uses it
- `/admin`: owner-only page to add games, edit the game list and create mechanic and entity pages

## How it fits together

```
Obsidian (laptop) ⇄ Obsidian Git ⇄ GitHub (lib/) ──push webhook──▶ server pulls lib/ → sync → Postgres
                                        ▲                                                     │
                     /admin commits ────┘                          React Router app (SSR) ◀───┘
lib/games.csv ──generate──▶ lib/games/*.md          IGDB / BoardGameGeek ──▶ generators
```

Markdown in `lib/` is the source of truth for pages: every sync makes the database match it. The
game list (status, platform, review, notes) belongs to the site and exists only in Postgres. Content
changes don't redeploy the app: a push to GitHub triggers a webhook, the server downloads
`lib/` and syncs in a few seconds. The schema is already multi-user (statuses live in per-user
`library_entries`, write-ups have an `author_id`), so accounts and in-browser editing can come
later without reshaping data.

## Setup

```bash
npm install
cp .env.example .env          # Twitch/IGDB credentials, BGG token, DATABASE_URL
docker compose up -d          # local Postgres on :5432
npm run db:migrate
npm run sync
npm run dev                   # http://localhost:5173
```

## Writing

### What goes where

| Page | File | Scope | What it is |
|---|---|---|---|
| Mechanic | `lib/mechanics/<Name>.md` | many games | a rule, verb or pattern: definition plus per-game notes |
| Enemy / boss / obstacle | `lib/entities/<Game>/<Name>.md` | one game | an in-world thing; lists the mechanics it uses |
| Game | `lib/games/<Game>.md` | one game | metadata, review and notes; can also hold per-game mechanic notes |

Rule of thumb: **if it has an in-world identity (a name, a look), it's an entity; if it's a
rule, it's a mechanic.** "Breakable platforms" is a mechanic note; Neva's "Portal Mouth" is an
obstacle that uses [[Momentum-Portal]] and [[Movement-Refresh]]. `lib/games/Neva.md` and
`lib/entities/Neva/` are the worked example. Templates for every type are in `lib/templates/`.

### Mechanics

```bash
npm run new:mechanic "Horse Riding"     # → lib/mechanics/Horse-Riding.md
```

```markdown
---
class: mechanic
title: Horse Riding
category: player-move
aliases: [Mounts]
tags: [traversal]
related: ["[[Fast-Travel]]"]
---
# Definition
What the mechanic is, independent of any game.

# Games
## [[Red-Dead-Redemption-2]]
How this game uses it.
```

`category` groups mechanics on game pages and the mechanics index: `system` (health,
resources), `player-move`, `combat`, `companion`, `environment` or `enemy-behaviour`.

Per-game notes can live in either place:

- in the mechanic file, as `## [[Game-File-Name]]` under `# Games`;
- in the game file, as `## [[Mechanic-File-Name]]` under `# Mechanics`, handy when journaling one
  game. A bare `[[Mechanic]]` line there (or `- [[Mechanic]]`) just marks it as used. A mechanic
  without a file yet still gets a placeholder page, so you can list them first and write later.

If both places have a note for the same pair, the mechanic file's wins (sync warns).

### Enemies, bosses and obstacles

```markdown
---
class: enemy            # or boss, obstacle
title: Darkness Mask
game: "[[Neva]]"
mechanics:
  - "[[Burrow-Teleport]]"
  - "[[Arcing-Projectile]]"
variant-of:             # another entity of the same game, e.g. "[[Darkness-Mask]]"
---
# Description
# Behaviour
# Counterplay
# Notes
```

All sections are optional. The mechanic pages list every entity that uses them.

### Games

`# Gameplay` and `# Synopsis` are the IGDB summary.

`status`, `platform`, `# Review` and `## Notes` only fill in your list entry the first time a game
is synced. After that the site ignores them: edit the entry on the site (see [Game list](#game-list)).

| Field | Description |
|---|---|
| `title` | Display title from IGDB (the filename loses punctuation) |
| `igdb-id`, `cover` | IGDB game id and cover `image_id` |
| `bgg-id`, `image`, `designers` | Tabletop games: BoardGameGeek id, image URL, designer names |
| `status` | `finished` / `playing` / `played` / `bought` / `not started` |
| `platform`, `engine`, `release`, `release-precision`, `release-human` | |
| `game-genre`, `game-modes`, `game-genre-tags`, `player-perspective` | lists |
| `developer`, `publisher`, `director` | `"[[Wiki-Links]]"` to studio/publisher/designer files |

### Renaming a page

Rename the file and list its old name, so links and lists follow it and the old address redirects:

```yaml
former-names: [Neva-2024]
```

This works for games, mechanics and entities.

### What sync protects

- A file it can't read (a typo in the header, or a header that isn't YAML) keeps its last good
  version on the site; the problem shows up under Errors in `/admin`.
- A game on anyone's list is never removed, and sync never changes a list. To delete a game, take it
  off the list first.
- Removing more than 20 pages in one go is refused until you allow it, with the checkbox in `/admin`
  or `npm run sync -- --allow-deletions`.

## Editing from anywhere

### Obsidian on your laptop

1. Clone the repo: `git clone https://github.com/duckenclaw/game-journaling.git`.
2. In Obsidian, *Open folder as vault* and pick the repo's `lib/` folder.
3. Install the community plugin **Obsidian Git**. In its settings set *Custom base path (Git
   repository path)* to `..`, and turn on auto pull on startup, and auto commit-and-sync
   every few minutes.

Each push reaches the site through the webhook, usually within seconds. Pull before editing
on another machine; Obsidian Git does it on startup.

### Game list

Logged in, every game page has a status menu and an **Edit review and notes** link.

The list can't be rebuilt from Git, so keep backups:

- Turn on scheduled backups for the Postgres service on Railway (its *Backups* tab).
- Download the list from `/admin` now and then: markdown to read, JSON to restore with
  `npm run list:restore -- game-list.json`. Entries in the file replace the ones in the database;
  others stay.

### Admin page

`/admin` (needs `ADMIN_PASSWORD` and `SESSION_SECRET`; without them it doesn't exist):

- **Add game**: search IGDB or BoardGameGeek, pick a result, set status and platform. It
  writes the game, studio and publisher files and the `games.csv` row. Using an existing list
  name refreshes that game, sets its status and platform, and keeps its review and notes.
- **New mechanic** and **New enemy / obstacle**: create files from the templates.
- **Pull & sync now**, plus the last sync's warnings.

With GitHub configured, every change is one commit on `main` (Obsidian picks it up on its
next pull) and the site updates right away. Without it (local dev), files are written to
`lib/` directly.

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
| `npm run generate` | Create markdown for every CSV game from IGDB |
| `npm run generate:single "Name"` | One game, with a picker (`--igdb-id 123` to skip it) |
| `npm run backfill:igdb` | Add `title`/`igdb-id`/`cover` to older files (`-- --auto` for clear matches only) |
| `npm run backfill:time` | Add `approximate-time` (hours, main story + sides, from IGDB time to beat) to games that lack it (`-- --force` refreshes all) |
| `npm run generate:tabletop` | Board games and TTRPGs (CSV platform `Tabletop`) from BoardGameGeek; `-- "Name" --bgg-id 123` for one |
| `npm run new:mechanic "Name"` | New mechanic file from the template |
| `npm run calendar` | Add upcoming releases to Apple Calendar |
| `npm test` | Tests for sync, page headers, saving and the game list; needs no database |
| `npm run list:restore -- file.json` | Put back a game list exported from `/admin` |
| `npm run typecheck` | Route typegen + `tsc` |

## Deployment (Railway)

The service settings live in `.railway/railway.ts` (Railway Infrastructure as Code): build with
`npm run build`, run `db:migrate` before each deploy, and serve `npm start`, which pulls `lib/`
from GitHub and syncs before starting the server (health-checked at `/healthz`). `watchPatterns`
limits rebuilds to code changes, so content pushes don't redeploy.

Railway doesn't read this file on deploy. After editing it, preview and apply the change:

```bash
railway config plan
railway config apply
```

Service variables:

| Variable | Value |
|---|---|
| `DATABASE_URL` | from the Postgres plugin |
| `GITHUB_TOKEN` | fine-grained token: only this repository, *Contents* read and write |
| `GITHUB_REPO`, `GITHUB_BRANCH` | `duckenclaw/game-journaling`, `main` |
| `GITHUB_WEBHOOK_SECRET` | random string, the same as in the webhook below |
| `CONTENT_DIR` | `/tmp/content` |
| `ADMIN_PASSWORD`, `SESSION_SECRET` | for `/admin` (`openssl rand -hex 32` for the secret) |
| `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`, `BGG_TOKEN` | only for adding games from `/admin` |
| `WIKI_OWNER` | optional, default `sen` |

Webhook: in the GitHub repo, *Settings → Webhooks → Add webhook*. Payload URL
`https://wiki.duckenclaw.eu/hooks/github`, content type `application/json`, the secret above,
*Just the push event*.

If GitHub can't be reached at boot, the server syncs the `lib/` that was in the build and
starts anyway. A sync never runs against an empty folder.

Domain: in Railway, add the custom domain `wiki.duckenclaw.eu`, then in Namecheap add a
`CNAME` record for host `wiki` pointing at the target Railway shows.

## Licence

Code: [MIT](LICENSE). Pages in `lib/`: [CC BY-SA 4.0](lib/LICENSE.md), except text imported from IGDB
and BoardGameGeek. The Pixeloid font has its own licence in `public/fonts/OFL.txt`.
