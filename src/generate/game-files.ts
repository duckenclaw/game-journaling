import { toSlug } from "../sync/wiki-link.js";
import {
  fetchGenres,
  fetchGameModes,
  fetchPlayerPerspectives,
  fetchKeywords,
  fetchThemes,
  fetchGameEngines,
  fetchInvolvedCompanies,
  fetchCompanies,
  fetchTimeToBeats,
  approximateHours,
} from "../igdb/client.js";
import type { IgdbGame, IgdbInvolvedCompany, ResolvedGameData } from "../igdb/types.js";
import { resolveReleasePrecision } from "../igdb/release-precision.js";
import { fetchBggThings, searchBgg, type BggThing, type BggThingType } from "../bgg/client.js";
import { rankByTitle } from "./title-match.js";
import { fsIO, type ContentIO } from "../content/io.js";
import { writeGameMarkdown, writePublisherMarkdown, writeStudioMarkdown, writeTabletopMarkdown, type GameWriteOptions } from "./markdown-writer.js";

// The pieces of game generation shared by the CLI (generate:single, generate:tabletop) and the
// admin page: look a game up, write its files, keep games.csv in step.

export const CSV_PATH = "lib/games.csv";
const CSV_HEADER = "name,status,platform,notes\n";

/** Fetch everything an IGDB game's file needs (genres, companies, engine...) by id. */
export async function resolveIgdbGame(igdbGame: IgdbGame): Promise<ResolvedGameData> {
  const [genres, gameModes, perspectives, keywords, themes, engines, involvedCompanies] = await Promise.all([
    fetchGenres(igdbGame.genres ?? []),
    fetchGameModes(igdbGame.game_modes ?? []),
    fetchPlayerPerspectives(igdbGame.player_perspectives ?? []),
    fetchKeywords(igdbGame.keywords ?? []),
    fetchThemes(igdbGame.themes ?? []),
    fetchGameEngines(igdbGame.game_engines ?? []),
    fetchInvolvedCompanies(igdbGame.involved_companies ?? []),
  ]);
  const companies = await fetchCompanies(involvedCompanies.map((ic) => ic.company));

  const timeToBeat = await fetchTimeToBeats([igdbGame.id]);
  const resolved = resolveGameData(
    igdbGame,
    new Map(genres.map((g) => [g.id, g.name])),
    new Map(gameModes.map((m) => [m.id, m.name])),
    new Map(perspectives.map((p) => [p.id, p.name])),
    new Map(keywords.map((k) => [k.id, k.name])),
    new Map(themes.map((t) => [t.id, t.name])),
    new Map(engines.map((e) => [e.id, e.name])),
    new Map(companies.map((c) => [c.id, c.name])),
    new Map(involvedCompanies.map((ic) => [ic.id, ic])),
  );
  return { ...resolved, approximateHours: approximateHours(timeToBeat.get(igdbGame.id)) };
}

/** Write a game file plus its studio and publisher files. Returns the paths written. */
export function writeIgdbGameFiles(
  slug: string,
  resolved: ResolvedGameData,
  options: GameWriteOptions,
  io: ContentIO = fsIO(),
): string[] {
  const written = [`lib/games/${slug}.md`];
  writeGameMarkdown(slug, resolved, options, io);

  const devSlugs = resolved.developers.map(toSlug);
  for (const devSlug of devSlugs) {
    writeStudioMarkdown(devSlug, [slug], io);
    written.push(`lib/studios/${devSlug}.md`);
  }
  for (const pubName of resolved.publishers) {
    const pubSlug = toSlug(pubName);
    writePublisherMarkdown(pubSlug, [slug], devSlugs, io);
    written.push(`lib/publishers/${pubSlug}.md`);
  }
  return written;
}

export function writeTabletopFiles(slug: string, thing: BggThing, options: GameWriteOptions, io: ContentIO = fsIO()): string[] {
  writeTabletopMarkdown(slug, thing, options, io);
  return [`lib/games/${slug}.md`];
}

const BGG_SEARCH_TYPES: BggThingType[] = ["boardgame", "rpgitem"];

/** BGG board games and RPG books for a title, ranked like IGDB results (name match, then ratings). */
export async function findBggCandidates(title: string, max = 20) {
  let hits = await searchBgg(title, BGG_SEARCH_TYPES, true);
  if (!hits.length) hits = await searchBgg(title, BGG_SEARCH_TYPES);
  const ids = [...new Set(hits.map((h) => h.id))].slice(0, max);
  const things = ids.length ? await fetchBggThings(ids) : [];
  return rankByTitle(things, title, (t) => t.name, (t) => t.usersRated);
}

/** An IGDB game with nothing found: a file with just the title, for writing into. */
export function emptyGameData(name: string): ResolvedGameData {
  return {
    igdbId: 0,
    name,
    coverImageId: null,
    genres: [],
    gameModes: [],
    playerPerspectives: [],
    keywords: [],
    themes: [],
    engine: null,
    developers: [],
    publishers: [],
    summary: null,
    storyline: null,
    releaseDate: null,
    releasePrecision: null,
    releaseHuman: null,
  };
}

// ──────────────────────────────────────────────
// games.csv
// ──────────────────────────────────────────────

function csvLines(io: ContentIO): { raw: string; lines: string[] } {
  const raw = io.read(CSV_PATH) ?? CSV_HEADER;
  return { raw, lines: raw.split("\n").filter((l) => l.trim() !== "") };
}

function rowIndex(lines: string[], gameName: string): number {
  const nameLC = gameName.trim().toLowerCase();
  return lines.findIndex((line, i) => i > 0 && line.split(",")[0]?.trim().toLowerCase() === nameLC);
}

/** Append a "not started" row unless the game is already listed. Returns whether it added one. */
export function ensureInCsv(gameName: string, platform = "PC", io: ContentIO = fsIO()): boolean {
  const { raw, lines } = csvLines(io);
  if (rowIndex(lines, gameName) >= 0) return false;
  const newLine = `${gameName.trim()},not started,${platform},`;
  io.write(CSV_PATH, (raw.endsWith("\n") ? raw : raw + "\n") + newLine + "\n");
  return true;
}

/** Add the game, or set status and platform on its existing row (notes are kept). */
export function upsertCsvRow(gameName: string, status: string, platform: string, io: ContentIO = fsIO()): void {
  const { lines } = csvLines(io);
  const i = rowIndex(lines, gameName);
  if (i < 0) {
    lines.push(`${gameName.trim()},${status},${platform},`);
  } else {
    const parts = lines[i].split(",");
    lines[i] = [parts[0].trim(), status, platform, parts.slice(3).join(",")].join(",");
  }
  io.write(CSV_PATH, lines.join("\n") + "\n");
}

/** A game's CSV status and platform by slug. */
export function readCsvEntry(slug: string, io: ContentIO = fsIO()): { status: string | null; platform: string | null } | null {
  const { lines } = csvLines(io);
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(",").map((p) => p.trim());
    if (toSlug(parts[0] ?? "") === slug) {
      return { status: normalizeStatus(parts[1] ?? null), platform: parts[2] || "PC" };
    }
  }
  return null;
}

function normalizeStatus(val: string | null): string | null {
  if (!val) return null;
  const n = val.trim().toLowerCase();
  if (n === "finished") return "finished";
  if (n === "playing") return "playing";
  if (n === "played" || n === "started") return "played";
  if (n === "bought") return "bought";
  if (n.startsWith("not start")) return "not started";
  if (n === "not finished") return "played";
  return null;
}

// ──────────────────────────────────────────────
// Labels
// ──────────────────────────────────────────────

/** IGDB game_type IDs → short human labels. */
const GAME_TYPE_LABELS: Record<number, string> = {
  0: "Main game",
  1: "DLC",
  2: "Expansion",
  3: "Bundle",
  4: "Standalone expansion",
  5: "Mod",
  6: "Episode",
  7: "Season",
  8: "Remake",
  9: "Remaster",
  10: "Expanded game",
  11: "Port",
  12: "Fork",
  13: "Pack",
  14: "Update",
};

export function gameTypeLabel(gameType: number | undefined): string {
  if (gameType == null) return "Game";
  return GAME_TYPE_LABELS[gameType] ?? "Game";
}

/** Format an IGDB search result as `Name  [Type · Year]` for the picker. */
export function formatChoice(game: IgdbGame): string {
  const year = game.first_release_date
    ? new Date(game.first_release_date * 1000).getUTCFullYear().toString()
    : "—";
  const ratings = game.total_rating_count ? ` · ${game.total_rating_count} ratings` : "";
  return `${game.name}  [${gameTypeLabel(game.game_type)} · ${year}${ratings}]`;
}


function resolveGameData(
  igdbGame: IgdbGame,
  genreMap: Map<number, string>,
  gameModeMap: Map<number, string>,
  perspectiveMap: Map<number, string>,
  keywordMap: Map<number, string>,
  themeMap: Map<number, string>,
  engineMap: Map<number, string>,
  companyMap: Map<number, string>,
  involvedCompanyMap: Map<number, IgdbInvolvedCompany>,
): ResolvedGameData {
  const developers: string[] = [];
  const publishers: string[] = [];

  // Use Sets to avoid duplicates (same company can appear multiple times)
  const developerSet = new Set<string>();
  const publisherSet = new Set<string>();

  for (const icId of igdbGame.involved_companies ?? []) {
    const ic = involvedCompanyMap.get(icId);
    if (!ic) continue;
    const companyName = companyMap.get(ic.company);
    if (!companyName) continue;

    if (ic.developer) developerSet.add(companyName);
    if (ic.publisher) publisherSet.add(companyName);
  }

  developers.push(...developerSet);
  publishers.push(...publisherSet);

  let releaseDate: string | null = null;
  if (igdbGame.first_release_date) {
    const d = new Date(igdbGame.first_release_date * 1000);
    releaseDate = d.toISOString().split("T")[0];
  }

  const resolveNames = (ids: number[] | undefined, map: Map<number, string>) =>
    ids?.map((id) => map.get(id)).filter((n): n is string => n != null) ?? [];

  const { precision, human } = resolveReleasePrecision(igdbGame);

  return {
    igdbId: igdbGame.id,
    name: igdbGame.name,
    coverImageId: igdbGame.cover?.image_id ?? null,
    genres: resolveNames(igdbGame.genres, genreMap),
    gameModes: resolveNames(igdbGame.game_modes, gameModeMap),
    playerPerspectives: resolveNames(igdbGame.player_perspectives, perspectiveMap),
    keywords: resolveNames(igdbGame.keywords, keywordMap),
    themes: resolveNames(igdbGame.themes, themeMap),
    engine: igdbGame.game_engines?.length
      ? (engineMap.get(igdbGame.game_engines[0]) ?? null)
      : null,
    developers,
    publishers,
    summary: igdbGame.summary ?? null,
    storyline: igdbGame.storyline ?? null,
    releaseDate,
    releasePrecision: precision,
    releaseHuman: human,
  };
}
