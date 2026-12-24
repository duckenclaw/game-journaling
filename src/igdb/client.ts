import { getAccessToken } from "./token-manager.js";
import { rankByTitle, type Ranked } from "../generate/title-match.js";
export { normalizeTitle } from "../generate/title-match.js";
import type { IgdbLink } from "../steam/match.js";
import type {
  IgdbGame,
  IgdbInvolvedCompany,
  IgdbCompany,
  IgdbGenre,
  IgdbGameMode,
  IgdbPlayerPerspective,
  IgdbKeyword,
  IgdbTheme,
  IgdbGameEngine,
} from "./types.js";

const IGDB_BASE_URL = "https://api.igdb.com/v4";
const RATE_LIMIT_MS = 260; // ~3.8 req/sec (IGDB limit is 4/sec)
const BATCH_SIZE = 500; // IGDB max IDs per query

let lastRequestTime = 0;

// ──────────────────────────────────────────────
// Core query function
// ──────────────────────────────────────────────

/**
 * Execute an IGDB Apicalypse query.
 * Handles rate limiting and authentication automatically.
 */
async function query<T>(endpoint: string, body: string): Promise<T[]> {
  // Rate limiting
  const elapsed = Date.now() - lastRequestTime;
  if (elapsed < RATE_LIMIT_MS) {
    await sleep(RATE_LIMIT_MS - elapsed);
  }

  const token = await getAccessToken();
  const clientId = process.env.TWITCH_CLIENT_ID;

  if (!clientId) {
    throw new Error("Missing TWITCH_CLIENT_ID in .env");
  }

  lastRequestTime = Date.now();

  const res = await fetch(`${IGDB_BASE_URL}/${endpoint}`, {
    method: "POST",
    headers: {
      "Client-ID": clientId,
      Authorization: `Bearer ${token}`,
      "Content-Type": "text/plain",
    },
    body,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`IGDB ${endpoint} failed (${res.status}): ${text}`);
  }

  return (await res.json()) as T[];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sanitize a name to remove problematic characters for YAML.
 * Removes quotes and other special characters that cause YAML parsing issues.
 */
function sanitizeName(name: string): string {
  return name
    .replace(/["'`]/g, "")  // remove quotes
    .replace(/[.]/g, "")    // remove periods
    .trim();
}

// ──────────────────────────────────────────────
// Game search
// ──────────────────────────────────────────────

const GAME_FIELDS = [
  "name",
  "genres",
  "game_modes",
  "player_perspectives",
  "keywords",
  "themes",
  "game_engines",
  "involved_companies",
  "summary",
  "storyline",
  "first_release_date",
  "release_dates.date",
  "release_dates.human",
  "game_type",
  "cover.image_id",
  "total_rating_count",
].join(",");

/**
 * Game types that are a game in their own right. Leaves out DLC, bundles, mods, episodes,
 * seasons, packs and updates, which otherwise crowd out the real game in search results.
 * 0 main, 4 standalone expansion, 8 remake, 9 remaster, 10 expanded game, 11 port.
 */
const PLAYABLE_GAME_TYPES = "(0,4,8,9,10,11)";

/**
 * Search for games by name. Returns up to `limit` matches, best first.
 */
export async function searchGames(
  name: string,
  limit = 10,
): Promise<IgdbGame[]> {
  // Escape double quotes in game name
  const escaped = name.replace(/"/g, '\\"');
  return query<IgdbGame>(
    "games",
    `search "${escaped}"; fields ${GAME_FIELDS}; limit ${limit};`,
  );
}

export type RankedCandidates = Ranked<IgdbGame>;

/**
 * Find the IGDB entry for a title. Full-text search alone matches on single words
 * ("No More Heroes 2" → Guitar Hero II), so it is combined with a prefix query, filtered
 * to real games and ranked by name match and rating count (the real game is nearly
 * always the one people have actually rated).
 */
export async function findGameCandidates(title: string): Promise<RankedCandidates> {
  const escaped = title.trim().replace(/"/g, '\\"');
  const [searched, prefixed] = await Promise.all([
    query<IgdbGame>(
      "games",
      `search "${escaped}"; fields ${GAME_FIELDS}; where game_type = ${PLAYABLE_GAME_TYPES}; limit 50;`,
    ),
    query<IgdbGame>(
      "games",
      `fields ${GAME_FIELDS}; where name ~ "${escaped}"* & game_type = ${PLAYABLE_GAME_TYPES}; sort total_rating_count desc; limit 20;`,
    ),
  ]);

  const byId = new Map<number, IgdbGame>();
  for (const g of [...prefixed, ...searched]) byId.set(g.id, g);

  return rankByTitle([...byId.values()], title, (g) => g.name, (g) => g.total_rating_count ?? 0);
}

/**
 * Fetch a specific game by its IGDB id. Lets callers bypass fuzzy search
 * when they already know exactly which entry they want.
 */
export async function fetchGameById(id: number): Promise<IgdbGame | null> {
  const results = await query<IgdbGame>(
    "games",
    `fields ${GAME_FIELDS}; where id = ${id}; limit 1;`,
  );
  return results[0] ?? null;
}

/** Many games at once, in no particular order; unknown ids are missing. */
export async function fetchGamesByIds(ids: number[]): Promise<IgdbGame[]> {
  return inBatches(ids, BATCH_SIZE, (list) => query<IgdbGame>("games", `fields ${GAME_FIELDS}; where id = (${list.join(",")}); limit ${BATCH_SIZE};`));
}

// ──────────────────────────────────────────────
// Steam
// ──────────────────────────────────────────────

const STEAM_SOURCE = 1; // external_game_sources: Steam
const LINKS_PER_REQUEST = 200; // a game can have several rows, and a response holds 500

async function inBatches<T, R>(items: T[], size: number, run: (batch: T[]) => Promise<R[]>): Promise<R[]> {
  const unique = [...new Set(items)];
  const out: R[] = [];
  for (let i = 0; i < unique.length; i += size) out.push(...(await run(unique.slice(i, i + size))));
  return out;
}

/** The IGDB game behind each Steam app, for the apps IGDB knows. */
export async function fetchSteamLinks(appIds: number[]): Promise<IgdbLink[]> {
  const rows = await inBatches(appIds, LINKS_PER_REQUEST, (list) =>
    query<{ uid: string; game?: IgdbLink["game"] }>(
      "external_games",
      `fields uid,game.name,game.game_type,game.version_parent,game.parent_game; where external_game_source = ${STEAM_SOURCE} & uid = (${list.map((a) => `"${a}"`).join(",")}); limit ${BATCH_SIZE};`,
    ),
  );
  return rows.flatMap((r) => (r.game ? [{ appId: Number(r.uid), game: r.game }] : []));
}

/** The Steam apps of each IGDB game, for the games that are on Steam. */
export async function fetchSteamApps(gameIds: number[]): Promise<Map<number, number[]>> {
  const rows = await inBatches(gameIds, LINKS_PER_REQUEST, (list) =>
    query<{ uid: string; game: number }>(
      "external_games",
      `fields uid,game; where external_game_source = ${STEAM_SOURCE} & game = (${list.join(",")}); limit ${BATCH_SIZE};`,
    ),
  );
  const apps = new Map<number, number[]>();
  for (const { uid, game } of rows) if (/^\d+$/.test(uid)) apps.set(game, [...(apps.get(game) ?? []), Number(uid)]);
  return apps;
}

// ──────────────────────────────────────────────
// Batch entity fetchers
// ──────────────────────────────────────────────

/**
 * Helper to batch-fetch entities by ID array.
 * Splits into chunks of BATCH_SIZE if needed.
 * Sanitizes name fields to remove problematic characters.
 */
async function batchFetchById<T extends { name: string }>(
  endpoint: string,
  ids: number[],
  fields: string = "name",
): Promise<T[]> {
  if (ids.length === 0) return [];

  const unique = [...new Set(ids)];
  const results: T[] = [];

  for (let i = 0; i < unique.length; i += BATCH_SIZE) {
    const chunk = unique.slice(i, i + BATCH_SIZE);
    const idList = chunk.join(",");
    const items = await query<T>(
      endpoint,
      `fields ${fields}; where id = (${idList}); limit ${chunk.length};`,
    );
    // Sanitize names in the results
    results.push(...items.map(item => ({ ...item, name: sanitizeName(item.name) })));
  }

  return results;
}

export async function fetchGenres(ids: number[]): Promise<IgdbGenre[]> {
  return batchFetchById<IgdbGenre>("genres", ids);
}

export async function fetchGameModes(ids: number[]): Promise<IgdbGameMode[]> {
  return batchFetchById<IgdbGameMode>("game_modes", ids);
}

export async function fetchPlayerPerspectives(
  ids: number[],
): Promise<IgdbPlayerPerspective[]> {
  return batchFetchById<IgdbPlayerPerspective>("player_perspectives", ids);
}

export async function fetchKeywords(ids: number[]): Promise<IgdbKeyword[]> {
  return batchFetchById<IgdbKeyword>("keywords", ids);
}

export async function fetchThemes(ids: number[]): Promise<IgdbTheme[]> {
  return batchFetchById<IgdbTheme>("themes", ids);
}

export async function fetchGameEngines(
  ids: number[],
): Promise<IgdbGameEngine[]> {
  return batchFetchById<IgdbGameEngine>("game_engines", ids);
}

export async function fetchCompanies(ids: number[]): Promise<IgdbCompany[]> {
  return batchFetchById<IgdbCompany>("companies", ids);
}

export async function fetchInvolvedCompanies(
  ids: number[],
): Promise<IgdbInvolvedCompany[]> {
  // IgdbInvolvedCompany doesn't have a name field, so we can't use the generic helper
  if (ids.length === 0) return [];

  const unique = [...new Set(ids)];
  const results: IgdbInvolvedCompany[] = [];

  for (let i = 0; i < unique.length; i += BATCH_SIZE) {
    const chunk = unique.slice(i, i + BATCH_SIZE);
    const idList = chunk.join(",");
    const items = await query<IgdbInvolvedCompany>(
      "involved_companies",
      `fields company,developer,publisher; where id = (${idList}); limit ${chunk.length};`,
    );
    results.push(...items);
  }

  return results;
}

// ──────────────────────────────────────────────
// Time to beat
// ──────────────────────────────────────────────

/** IGDB's crowd-sourced completion times, in seconds. `normally` = main story + side content. */
export interface IgdbTimeToBeat {
  game_id: number;
  hastily?: number;
  normally?: number;
  completely?: number;
  count?: number;
}

/** Main + extras time in hours, rounded to the half hour (IGDB stores seconds). */
export function approximateHours(ttb: IgdbTimeToBeat | undefined): number | null {
  const seconds = ttb?.normally ?? null;
  if (!seconds) return null;
  const hours = Math.max(0.5, Math.round(seconds / 1800) / 2);
  // Crowd-sourced: a handful of joke submissions (Gorilla Tag at 277,000 h) would top every sort.
  return hours <= MAX_PLAUSIBLE_HOURS ? hours : null;
}

const MAX_PLAUSIBLE_HOURS = 1000;

/** Time-to-beat rows for many games at once (games without data are simply missing). */
export async function fetchTimeToBeats(gameIds: number[]): Promise<Map<number, IgdbTimeToBeat>> {
  const out = new Map<number, IgdbTimeToBeat>();
  for (let i = 0; i < gameIds.length; i += BATCH_SIZE) {
    const ids = gameIds.slice(i, i + BATCH_SIZE);
    const rows = await query<IgdbTimeToBeat>(
      "game_time_to_beats",
      `fields game_id,hastily,normally,completely,count; where game_id = (${ids.join(",")}); limit ${BATCH_SIZE};`,
    );
    for (const r of rows) out.set(r.game_id, r);
  }
  return out;
}
