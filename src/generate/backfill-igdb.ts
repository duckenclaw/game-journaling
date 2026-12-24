import "dotenv/config";
import fs from "node:fs";
import { globSync } from "glob";
import { parseFrontmatter, readFrontmatter } from "../content/frontmatter.js";
import { fetchGameById, findGameCandidates, normalizeTitle } from "../igdb/client.js";
import type { IgdbGame } from "../igdb/types.js";
import { parseCsvFile } from "../sync/csv-parser.js";
import { slugFromPath, toSlug } from "../sync/wiki-link.js";
import { formatChoice } from "./game-files.js";
import { yamlString } from "./markdown-writer.js";
import { selectFromList } from "./select-prompt.js";

// Adds `title`, `igdb-id` and `cover` to game files that predate those fields.
//
//   npm run backfill:igdb            clear matches are accepted, the rest are prompted
//   npm run backfill:igdb -- --auto  clear matches only; ambiguous games are listed, not touched
//
// Tabletop games are skipped; they come from BoardGameGeek (`npm run generate:tabletop`).
//
// Only those three frontmatter lines are written; the rest of each file is left byte-for-byte.

const auto = process.argv.includes("--auto") || !process.stdin.isTTY;

const csvTitles = new Map(parseCsvFile("lib/games.csv").map((g) => [g.slug, g.row.name]));

/** Tabletop games are not on IGDB; `npm run generate:tabletop` handles them through BGG. */
const tabletop = new Set(
  parseCsvFile("lib/games.csv")
    .filter((g) => g.row.platform === "Tabletop")
    .map((g) => g.slug),
);

const sameDay = (g: IgdbGame, release: unknown) => {
  const day = release instanceof Date ? release.toISOString().slice(0, 10) : String(release ?? "");
  return !!g.first_release_date && new Date(g.first_release_date * 1000).toISOString().slice(0, 10) === day;
};

let updated = 0;
const skipped: string[] = [];
const regenerate: string[] = [];
const notFound: string[] = [];

const files = globSync("lib/games/*.md").sort();
const todo = files.filter((f) => {
  const fm = readFrontmatter(f).data;
  return (!fm["igdb-id"] || !fm.cover) && fm.platform !== "Tabletop" && !fm["bgg-id"] && !tabletop.has(toSlug(slugFromPath(f)));
});

console.log(`=== IGDB backfill: ${todo.length} of ${files.length} game files need it ${auto ? "(auto)" : ""}===\n`);

for (const filePath of todo) {
  const slug = slugFromPath(filePath);
  const raw = fs.readFileSync(filePath, "utf-8");
  const fm = parseFrontmatter(raw).data as Record<string, any>;
  const title: string = fm.title ?? csvTitles.get(slug) ?? slug.replace(/-/g, " ");

  let game: IgdbGame | null = null;

  if (fm["igdb-id"]) {
    // Already linked, only the cover (or title) is missing.
    game = await fetchGameById(Number(fm["igdb-id"]));
  } else {
    const { ranked, confident } = await findGameCandidates(title);
    // The file was generated from one specific IGDB entry, so its release date can break ties
    // between exact-name re-releases.
    const exactSameDay = ranked.filter((g) => normalizeTitle(g.name) === normalizeTitle(title) && sameDay(g, fm.release));

    // "Spider-Man 2" (2004) is a confident exact match, but the file came from "Marvel's
    // Spider-Man 2": when a comparably popular game containing the title matches the file's
    // date, let a human choose. Obscure lookalikes ("Portal Maze 2") don't count.
    const rival =
      confident && fm.release && !sameDay(confident, fm.release)
        ? ranked.find(
            (g) =>
              g !== confident &&
              sameDay(g, fm.release) &&
              normalizeTitle(g.name).includes(normalizeTitle(title)) &&
              (g.total_rating_count ?? 0) * 5 >= (confident.total_rating_count ?? 0),
          )
        : undefined;

    if (confident && !rival) game = confident;
    else if (exactSameDay.length === 1) game = exactSameDay[0];
    else if (ranked.length === 0) {
      notFound.push(slug);
      continue;
    } else if (auto) {
      skipped.push(`${slug} (best guess: ${rival ? `${confident!.name} or ${rival.name}` : ranked[0].name})`);
      continue;
    } else {
      console.log(`\n  ${slug} — "${title}"`);
      const choices = rival ? [rival, ...ranked.filter((g) => g !== rival)] : ranked;
      game = await selectFromList(choices.slice(0, 15), formatChoice, {
        message: "  ↑/↓ choose, Enter confirm, Esc skip:",
      });
      if (!game) {
        skipped.push(`${slug} (skipped by you)`);
        continue;
      }
    }
  }

  if (!game) {
    notFound.push(slug);
    continue;
  }

  const next = setFrontmatterLines(raw, {
    title: yamlString(fm.title ?? game.name),
    "igdb-id": String(game.id),
    cover: game.cover?.image_id ?? "",
  });
  if (next !== raw) {
    fs.writeFileSync(filePath, next, "utf-8");
    updated++;
    console.log(`  ✓ ${slug} → ${game.name} (#${game.id})${game.cover ? "" : " [no cover]"}`);
  }

  // A file whose release date doesn't match was generated from a different game: its
  // genres, summary and credits are wrong too.
  if (fm.release && game.first_release_date && !sameDay(game, fm.release)) {
    regenerate.push(`npm run generate:single -- "${title}" --igdb-id ${game.id}`);
  }
}

console.log(`\n=== Done: ${updated} updated ===`);
if (skipped.length) {
  console.log(`\n  Ambiguous, not touched (${skipped.length}) — rerun without --auto to choose:`);
  for (const s of skipped) console.log(`    ${s}`);
}
if (regenerate.length) {
  console.log(`\n  Metadata came from a different game (${regenerate.length}); regenerate (keeps Review and Notes):`);
  for (const s of regenerate) console.log(`    ${s}`);
}
if (notFound.length) {
  console.log(`\n  No IGDB result (${notFound.length}) — add igdb-id by hand or rename:`);
  for (const s of notFound) console.log(`    ${s}`);
}
console.log("\nRun `npm run sync` to load the changes into the database.");

/**
 * Set top-level frontmatter keys by editing their lines. Existing keys are replaced in place;
 * new ones go right after `class:` so files keep a consistent order.
 */
function setFrontmatterLines(raw: string, values: Record<string, string>): string {
  const match = raw.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return raw;
  let lines = match[1].split("\n");

  const missing: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    const line = value ? `${key}: ${value}` : `${key}:`;
    const i = lines.findIndex((l) => l.startsWith(`${key}:`));
    if (i >= 0) lines[i] = line;
    else missing.push(line);
  }
  if (missing.length) {
    const at = lines.findIndex((l) => l.startsWith("class:")) + 1;
    lines = [...lines.slice(0, at), ...missing, ...lines.slice(at)];
  }

  return `---\n${lines.join("\n")}\n---` + raw.slice(match[0].length);
}
