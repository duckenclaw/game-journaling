import "dotenv/config";
import fs from "node:fs";
import { readFrontmatter } from "../content/frontmatter.js";
import { fetchBggThings, type BggThing } from "../bgg/client.js";
import { syncIfConfigured } from "../sync/run.js";
import { parseCsvFile } from "../sync/csv-parser.js";
import { ensureInCsv, findBggCandidates, writeTabletopFiles } from "./game-files.js";
import { selectFromList } from "./select-prompt.js";

// Board games and tabletop RPGs aren't on IGDB, so their files come from BoardGameGeek.
//
//   npm run generate:tabletop                     every Tabletop row in games.csv without a bgg-id
//   npm run generate:tabletop -- --auto           only clear matches; ambiguous ones are listed
//   npm run generate:tabletop -- "Munchkin"       one game (added to the CSV if missing)
//   npm run generate:tabletop -- "Munchkin" --bgg-id 1927   skip the search
//   npm run generate:tabletop -- --refresh        also redo games that already have a bgg-id
//
// Needs BGG_TOKEN (see src/bgg/client.ts). Review and Notes in existing files are kept.

const MAX_CANDIDATES = 20;

const args = process.argv.slice(2);
const auto = args.includes("--auto") || !process.stdin.isTTY;
const refresh = args.includes("--refresh");
const idFlag = args.findIndex((a) => a === "--bgg-id");
const bggId = idFlag >= 0 ? Number(args[idFlag + 1]) : null;
const name = args
  .filter((a, i) => !a.startsWith("--") && !(idFlag >= 0 && i === idFlag + 1))
  .join(" ")
  .trim();

if (!process.env.BGG_TOKEN) {
  console.error("Missing BGG_TOKEN in .env.");
  console.error("BGG's XML API needs an application token: register one at https://boardgamegeek.com/applications");
  process.exit(1);
}

if (bggId != null && (!Number.isInteger(bggId) || bggId <= 0)) {
  console.error("--bgg-id expects a numeric BGG id (the number in a boardgamegeek.com URL).");
  process.exit(1);
}
if (bggId != null && !name) {
  console.error('--bgg-id needs a game name too: npm run generate:tabletop -- "Name" --bgg-id 123');
  process.exit(1);
}

if (name) ensureInCsv(name, "Tabletop");

const csv = parseCsvFile("lib/games.csv");
const rows = name
  ? csv.filter((g) => g.row.name.toLowerCase() === name.toLowerCase())
  : csv.filter((g) => g.row.platform === "Tabletop" && (refresh || !hasBggId(g.slug)));

console.log(`=== BGG: ${rows.length} tabletop game${rows.length === 1 ? "" : "s"} ${auto ? "(auto)" : ""}===\n`);

const written: string[] = [];
const skipped: string[] = [];
const notFound: string[] = [];

for (const { slug, row } of rows) {
  let thing: BggThing | null = null;

  if (bggId != null) {
    [thing] = await fetchBggThings([bggId]);
    if (!thing) {
      console.error(`  No BGG thing with id ${bggId}.`);
      process.exit(1);
    }
  } else {
    const { ranked, confident } = await findBggCandidates(row.name, MAX_CANDIDATES);

    if (confident) thing = confident;
    else if (!ranked.length) {
      notFound.push(row.name);
      continue;
    } else if (auto) {
      skipped.push(`${row.name} (best guess: ${ranked[0].name}, ${ranked[0].type})`);
      continue;
    } else {
      console.log(`\n  ${row.name}`);
      thing = await selectFromList(ranked.slice(0, 15), formatThing, {
        message: "  ↑/↓ choose, Enter confirm, Esc skip:",
      });
      if (!thing) {
        skipped.push(`${row.name} (skipped by you)`);
        continue;
      }
    }
  }

  writeTabletopFiles(slug, thing, { status: row.status, platform: row.platform ?? "Tabletop" });
  written.push(slug);
  console.log(`  ✓ ${row.name} → ${thing.name} (${thing.type} #${thing.id})${thing.image ? "" : " [no image]"}`);
}

console.log(`\n=== Done: ${written.length} written ===`);
if (skipped.length) {
  console.log(`\n  Not written (${skipped.length}): rerun without --auto to choose, or pass --bgg-id:`);
  for (const s of skipped) console.log(`    ${s}`);
}
if (notFound.length) {
  console.log(`\n  Nothing on BGG (${notFound.length}): find it on boardgamegeek.com and pass --bgg-id:`);
  for (const s of notFound) console.log(`    ${s}`);
}

if (written.length) {
  console.log();
  await syncIfConfigured();
}

// ──────────────────────────────────────────────

function hasBggId(slug: string): boolean {
  const file = `lib/games/${slug}.md`;
  return fs.existsSync(file) && !!readFrontmatter(file).data["bgg-id"];
}

function formatThing(t: BggThing): string {
  const kind = t.type === "rpgitem" ? "RPG book" : "Board game";
  return `${t.name}  [${kind} · ${t.year ?? "—"} · ${t.usersRated} ratings]`;
}
