import type { IgdbGame } from "../igdb/types.js";
import { normalizeTitle } from "../generate/title-match.js";
import { toSlug } from "../sync/wiki-link.js";

// Which wiki page a Steam app belongs to. Pure functions; the lookups are in import-pages.ts.

export interface ExistingPage {
  slug: string;
  title: string;
  igdbId: number | null;
}

/** What IGDB says about a Steam app. */
export interface IgdbLink {
  appId: number;
  game: { id: number; name: string; game_type?: number; version_parent?: number; parent_game?: number };
}

const DLC = 1;
const EXPANSION = 2;
const PACK = 13;
const UPDATE = 14;

/**
 * The IGDB game an app stands for, or null for DLC. "Game of the Year" editions and the like count
 * as the game itself, so they don't get a second page; remasters and remakes are their own games.
 */
export function igdbGameFor({ game }: IgdbLink, pages: ExistingPage[]): number | null {
  if (pages.some((p) => p.igdbId === game.id)) return game.id;
  if (game.version_parent) return game.version_parent;
  if (game.game_type === UPDATE && game.parent_game) return game.parent_game;
  if (game.game_type === DLC || game.game_type === EXPANSION || game.game_type === PACK) return null;
  return game.id;
}

const EDITION = /edition|remaster|redux|\bhd\b|director'?s cut|\bplus\b|\bver\b|enhanced|definitive/i;
const EDITION_TYPES = [3, 9, 10, 11]; // bundle, remaster, expanded game, port

/**
 * The page an edition belongs to, when its original already has one: "The Witcher: Enhanced Edition"
 * is The Witcher, so it shouldn't show up as a second game that was never played.
 */
export function pageOfEdition<P extends ExistingPage>({ game }: IgdbLink, pages: P[]): P | null {
  if (!EDITION_TYPES.includes(game.game_type ?? 0) || pages.some((p) => p.igdbId === game.id)) return null;
  const original = pages.find((p) => p.igdbId != null && p.igdbId === game.parent_game);
  if (!original || !normalizeTitle(game.name).startsWith(normalizeTitle(original.title))) return null;
  return EDITION.test(game.name) && !EDITION.test(original.title) ? original : null;
}

/** File names for new games: as usual, plus the year when another game has the name. */
export function planPages(games: IgdbGame[], existing: ExistingPage[]): { game: IgdbGame; slug: string; isNew: boolean }[] {
  const byId = new Map(existing.filter((p) => p.igdbId).map((p) => [p.igdbId, p.slug]));
  // Pages somebody started without linking them to IGDB.
  const byTitle = new Map(existing.filter((p) => !p.igdbId).map((p) => [normalizeTitle(p.title), p.slug]));
  const taken = new Set(existing.map((p) => p.slug.toLowerCase()));

  return games.map((game) => {
    const known = byId.get(game.id) ?? byTitle.get(normalizeTitle(game.name));
    if (known) return { game, slug: known, isNew: false };
    const base = toSlug(game.name.replace(/[#[\]]/g, " "));
    const year = game.first_release_date ? new Date(game.first_release_date * 1000).getUTCFullYear() : null;
    const slug = [base, `${base}-${year ?? game.id}`, `${base}-${game.id}`].find((s) => !taken.has(s.toLowerCase()))!;
    taken.add(slug.toLowerCase());
    return { game, slug, isNew: true };
  });
}
