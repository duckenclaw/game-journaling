import "dotenv/config";
import { toSlug } from "../sync/wiki-link.js";
import { syncIfConfigured, summarize } from "../sync/run.js";
import { findGameCandidates, fetchGameById } from "../igdb/client.js";
import type { IgdbGame } from "../igdb/types.js";
import { selectFromList } from "./select-prompt.js";
import { syncCalendarQuietly } from "../calendar/sync-calendar.js";
import {
  emptyGameData,
  ensureInCsv,
  formatChoice,
  readCsvEntry,
  resolveIgdbGame,
  writeIgdbGameFiles,
} from "./game-files.js";

export { formatChoice };

/**
 * Generate markdown for a single game.
 * Adds to CSV if not present. Always overwrites the game .md file (Review and Notes are kept).
 */
export async function generateSingle(gameName: string, igdbId?: number): Promise<void> {
  if (!gameName || gameName.trim() === "") {
    console.error("Error: Please provide a game name.");
    console.log('Usage: npm run generate:single "Game Name"');
    process.exit(1);
  }

  const slug = toSlug(gameName.trim());
  console.log(`=== Generate Single: ${gameName} ===\n`);
  console.log(`  Slug: ${slug}`);

  // ── Step 1: Check/update CSV ──────────────────
  const added = ensureInCsv(gameName.trim());
  console.log(added ? "  Added to CSV (status: not started, platform: PC)" : "  Already in CSV");

  // ── Step 2: Resolve the IGDB entry ────────────
  let igdbGame: IgdbGame | null;

  if (igdbId != null) {
    console.log(`\n  Fetching IGDB id ${igdbId}...`);
    igdbGame = await fetchGameById(igdbId);
    if (!igdbGame) {
      console.error(`  Error: no IGDB game with id ${igdbId}.`);
      process.exit(1);
    }
  } else {
    console.log("\n  Searching IGDB...");
    // Ranked best first; only real games (no DLC, packs or mods).
    const matches = (await findGameCandidates(gameName.trim())).ranked.slice(0, 15);

    if (matches.length <= 1) {
      igdbGame = matches[0] ?? null;
    } else {
      console.log(`  ${matches.length} results found.\n`);
      igdbGame = await selectFromList(matches, formatChoice, {
        message: "  Use ↑/↓ to choose a game, Enter to confirm, Esc to cancel:",
      });
      if (!igdbGame) {
        console.log("\n  Cancelled. No files written.\n");
        return;
      }
    }
  }

  const csvData = readCsvEntry(slug);
  const options = { status: csvData?.status ?? "not started", platform: csvData?.platform ?? "PC" };

  if (!igdbGame) {
    console.log(`  [warn] "${gameName}" not found on IGDB. Writing empty template.`);
    writeIgdbGameFiles(slug, emptyGameData(gameName.trim()), options);
    console.log(`\n  Wrote: lib/games/${slug}.md (empty template)`);
    await syncAndReport(slug);
    return;
  }

  console.log(`  Found: "${igdbGame.name}" (IGDB ID: ${igdbGame.id})`);
  console.log("  Fetching entity details...");
  const resolved = await resolveIgdbGame(igdbGame);

  console.log();
  for (const file of writeIgdbGameFiles(slug, resolved, options)) console.log(`  Wrote: ${file}`);

  await syncAndReport(slug);
}

async function syncAndReport(slug: string): Promise<void> {
  console.log("\n  Syncing database...");
  const report = await syncIfConfigured();
  if (report) {
    const { created, updated } = summarize(report);
    console.log(`  DB: ${created} created, ${updated} updated\n`);
  }
  syncCalendarQuietly([slug]);
}
