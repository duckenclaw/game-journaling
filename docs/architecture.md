# Opening the wiki to other people

Status: agreed direction, 24 December 2026. Problems 1, 3, 4, 5 and 6 below are fixed, the licences
are in place, the game list lives only on the site, and the pages have their own repo (steps 1 to 3 below). The rest is still to do.

## Summary

**Keep the app and change who owns which data.** The current stack (markdown in Git, synced into
Postgres, served by React Router) suits a markdown wiki that takes contributions through GitHub.
A rebuild would replace working code: webhook sync, `[[links]]`, red links, IGDB import, page
sanitizing. An off-the-shelf wiki would lose the part that makes this one different, which is the
link between a mechanic, a game and an enemy.

One rule drives the design:

> **Git owns pages. The database owns people.**

- Anything about a game or a mechanic is a markdown file in Git. Its Postgres copy is an index
  that can be rebuilt at any time.
- Anything about a person (account, trust level, game list, notes) lives only in Postgres.

Today both kinds sit in the same game file. Separating them is most of the work.

## Decisions made

| Question | Decision |
|---|---|
| How people edit | A markdown editor on the site, signed in with GitHub. Direct GitHub pull requests work too. |
| When edits go live | New contributors wait for approval. Trusted people publish straight away. |
| Other people's game lists | Later, but the data is laid out for them now. |
| Where my own list lives | On the website, in the database. |

## What has to change first

How things were when tested on 24 December against a temporary database and a copy of the content.

| # | Problem | What happens | Fix |
|---|---|---|---|
| 1 | **A page can run code on the server.** `gray-matter` executes the header of a file that starts with `---js`. | Whoever gets such a page merged, or previewed in an editor, can read the server's secrets. | Turn off every header format except YAML, in one shared parse function. |
| 2 | **A page can run code on my laptop.** The vault has DataviewJS enabled, and `Home.md` already uses it to run shell commands. | A merged page containing a `dataviewjs` block runs when I open it in Obsidian. | Reject such blocks in the content check, and turn DataviewJS off once `Home.md` is retired. |
| 3 | **Renaming a page deletes data.** Sync treats a rename as delete plus create. | Renaming `Neva.md` (with no `games.csv` row) deleted another user's list entry and all 11 Neva enemy pages. Sync reported success. | Track renames, and make the database refuse to delete a game that is on someone's list. |
| 4 | **A typo blanks a page.** Invalid headers sync as an empty stub. | One wrong letter in `Hades.md` removed its IGDB id, cover and genres from the site. | Keep the last good version and report the error. |
| 5 | **Removing `status` from files would erase my list.** Sync copies the files over the database. | Status and notes for Stellar Blade became empty. | Stop syncing the list *before* removing it from the files. |
| 6 | **Simultaneous edits overwrite each other.** `commitFiles` retried on top of the newest commit without checking whether the same file changed. | The later save silently wins. | Send the version the editor started from, and refuse to save if it moved. |

Problems 1 and 2 need someone else's content to reach the repo, so they aren't urgent while I'm the
only author. They must be fixed before the first outside contribution.

## Target architecture

```mermaid
flowchart LR
  O[Obsidian] -->|push| C
  G[Contributor on GitHub] -->|pull request| C
  E[Contributor in site editor] --> A
  A -->|new contributor: pull request| C
  A -->|trusted: commit| C
  C[(Content repo: markdown)] -->|webhook| A[Wiki app]
  A -->|page index, rebuildable| D[(Postgres)]
  A -->|accounts, lists, proposals| D
```

### Two repositories

| Repo | Holds | Who can change it |
|---|---|---|
| Content (new) | `lib/`, templates, contributing guide, content licence | Contributors by pull request; trusted people |
| App (this one) | Code, migrations, deployment | Me |

With one repo, a content pull request can also change the code that gets deployed. With two, I can
give someone merge rights on pages without giving them the server.

The split is cheap. The app already reads its content location from `GITHUB_REPO` and
`CONTENT_DIR`. Keeping the `lib/` folder name in the new repo avoids touching the paths in the code.

### What lives where

| Data | Today | Target |
|---|---|---|
| Title, release, genres, studio, publisher | Game file | Game file |
| Mechanics, enemies, bosses, obstacles | Markdown | Markdown, unchanged |
| Status, platform, review, notes | Game file **and** `games.csv` | `library_entries` in Postgres |
| IGDB summary and storyline | Game file | Postgres, shown as "Summary from IGDB" until someone writes the section |
| Studio and publisher pages | 585 files, 1 with any text | Built from game files; a file exists only once someone writes one |
| Page history and authorship | Git, but the site credits everything to me | Git, shown on the page |

Three clean-ups come with this:

- **`games.csv` goes away.** Its status disagrees with the game file for 32 games, and 20 games exist
  only there. Those 20 get real files, except duplicates such as "Kingdom Come Deliverance 2".
- **Empty studio and publisher files go away.** They repeat what game files say, and the copies
  drift: the live site credits Kingdom Come: Deliverance II to Dambuster Studios because of one stale
  studio file.
- **IGDB text leaves the repo.** 424 of 433 game files have a Gameplay section, mostly imported.
  I can't put other people's text under an open licence.

### Page identity

The file name stays the URL. A renamed page lists its old names:

```yaml
title: Neva
former-names: [Neva-2024]
```

Sync uses this (or a matching IGDB id) to update the existing row instead of replacing it, and the old URL redirects. The
content check fails if a page disappears and nothing claims its old name, unless the pull request is
marked as a deliberate deletion.

Two safety nets sit behind that:

- `library_entries` no longer cascades when a game is deleted. A game on someone else's list stays.
- A sync that would remove more than 20 pages stops until it is allowed in the admin page.

### Editing on the site

1. **Edit** on any page opens its markdown with a live preview, which reuses `renderMarkdown`.
   Header fields appear as a form, so nobody has to write YAML. `[[` suggests existing pages.
2. **Save** runs the content check on the server.
3. A **new contributor's** save becomes a branch and a pull request. A **trusted** person's save
   becomes a commit on `main`, live within seconds.
4. I approve or reject on GitHub, or in a review queue in `/admin` that shows the rendered page and what
   changes.

GitHub sign-in only identifies the person and asks for no access to their repositories. The app
commits through its own **GitHub App**, limited to the content repo, and sets the contributor as the
commit author using their GitHub no-reply address. A contributor's own sign-in can't create the
branch, because it never has more rights than the contributor has on the repo.

The App may bypass the rule that protects `main`, so the site is what enforces the review: it publishes
only the exact version a maintainer looked at, only if that changes the one page it was made for, and only
after the content check. If the page changed in the meantime, the change is moved onto the newest version
in the editor and looked at again.

Every page also gets an **Edit on GitHub** link for people who prefer that.

### The content check

One command, `npm run check`, used in three places: on pull requests, in the site editor, and
locally. It reuses the schemas in `src/sync/validators.ts` and rejects:

- invalid headers, unknown categories, duplicate IGDB ids and duplicate page names
- anything that isn't a `.md` file in an expected folder (this also blocks a planted `.obsidian/`)
- `dataviewjs` blocks, inline scripts and raw HTML
- pages removed or renamed without `former-names`
- personal fields such as `status` in a shared page

Links to unwritten pages are only a note, since red links are useful.

On GitHub the check runs from the app repo's code, never from the pull request, and without secrets.

### People and trust

| Role | Can |
|---|---|
| New | Propose edits, up to 5 open at once |
| Trusted | Publish directly |
| Maintainer | Approve edits, change roles (only the owner chooses maintainers), rename and delete pages |
| Blocked | Read |

Better Auth handles sign-in. It works with Drizzle and with the numeric ids `users` already has. My
account becomes the first maintainer, which replaces `ADMIN_PASSWORD`. People are recognised by GitHub's
account number, never by login or email, and no GitHub token, email, IP address or browser is stored.

New or changed tables:

- `users`: add GitHub login and role; `accounts` holds the GitHub id, `sessions` who is signed in (done)
- `proposals`: author, page, pull request number, state (updated by webhook); the text stays on GitHub (done)
- `games`, `mechanics`, `entities`: `former_names`, for redirects (done)
- `library_entries`: same columns, but no longer written by sync

### Game pages and personal lists

- `/games/Neva` becomes neutral and shared. My status and notes leave it.
- `/u/sen` stays my list. `/u/sen/Neva` shows my status, review and notes.
- When signed in, I see my status on the game page with a control to change it.

`library_entries` is already stored per user, so opening lists to everyone later means showing that
control to everyone.

**Backups become essential.** Today the database can be rebuilt from Git. Once it holds my list, it
can't. That needs scheduled Postgres backups, one tested restore, and an export of my list as
markdown.

## Order of work

Each step is useful by itself. Outside contributions can start after step 3.

1. **Make it safe.** Fix problems 1, 3, 4 and 6, with tests. *Done.*
2. **Move my list to the site.** The site owns the list, it is out of the game files, and `games.csv`,
   `Home.md` and the Obsidian setup are gone. *Done.* Still to do on my laptop: turn DataviewJS off
   if I keep using Obsidian.
3. **Open the content repo.** *Built; it opens when the new repo is published and the server points at
   it.* Split it out with its history, add the check, protect `main`, write the
   contributing guide, add licences, and add **Edit on GitHub** links. *People can then contribute.*
   Left for later: dropping empty studio and publisher files, and moving IGDB text out of the pages.
4. **Add the site editor.** In two parts:
   1. The editor itself: details form, text with preview and link suggestions, the content check and
      conflict detection on every save. Only for me, with the admin password. *Done.*
   2. Opening it to others: GitHub sign-in, proposals, the review queue and roles. *Built; it opens when
      the GitHub App is set up.* *To do:* contributors adding games and enemies (they can edit those pages
      and write mechanics), deleting your own account, and then dropping `ADMIN_PASSWORD`.
5. **Later, if wanted.** Lists for everyone, contributor names on pages, image uploads, other sign-in
   methods.

After step 3, wait and see who turns up. Step 4 is the largest, and real contributions will show what
the editor needs.

## Still open

- **IGDB terms.** Their documentation says the API is free for non-commercial use under the Twitch
  Developer Service Agreement. I found nothing about republishing their text, so read that agreement
  before step 3. Ads or paid features would need their commercial partnership.
- **Notes worth sharing.** 18 game files have personal notes, and some are really mechanic write-ups,
  such as the lockpicking minigames in Stellar Blade. They move to my list as they are. Turning the
  good ones into mechanic pages is manual, and would give contributors examples to follow.

## Alternatives considered

| Option | Why not |
|---|---|
| Database as the source of truth, with its own revision history | Loses Obsidian, pull requests and free history, and means building diff, revert and merge. This was the earlier plan for phase 2; this proposal replaces it. |
| Wiki.js, MediaWiki or similar | No built-in idea of "how this game uses this mechanic", and the importers would need rewriting. |
| Static site built from Git | Works for pages, but accounts, lists and the editor need a server anyway. |
| One repo with protected folders | Workable, but page editors and server code stay in one place, which is the risk to remove. |
