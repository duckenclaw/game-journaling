import { humanize, STATUSES } from "./format";

export interface StatRow {
  name: string;
  games: number;
  /** Time spent in the group's games, see hoursIn; games without any add nothing. */
  hours: number;
}

export interface LibraryStats {
  /** Every game on the list; the groups below count finished ones only. */
  total: number;
  byStatus: { status: string; games: number }[];
  /** Time spent in all games, whatever the status. */
  hoursPlayed: number;
  mostPlayed: { slug: string; title: string; status: string | null; hours: number; estimated: boolean }[];
  finished: number;
  hours: number;
  /** Finished games with a known or estimated time, so the reader can tell how complete `hours` is. */
  timed: number;
  byGenre: StatRow[];
  byPlatform: StatRow[];
  byStudio: StatRow[];
  byPublisher: StatRow[];
}

interface StatGame {
  slug: string;
  title: string;
  minutesPlayed: number | null;
  status: string | null;
  hours: number | null;
  platform: string | null;
  genres: string[];
  developers: string[];
  publishers: string[];
}

/**
 * Hours spent in a game: what Steam counted, or else the time to beat. The estimate only stands in
 * for finished games; it says nothing about how long an unfinished one was played.
 */
export function hoursIn(g: Pick<StatGame, "status" | "hours" | "minutesPlayed">): { hours: number; estimated: boolean } | null {
  if (g.minutesPlayed) return { hours: g.minutesPlayed / 60, estimated: false };
  if (g.status === "finished" && g.hours != null) return { hours: g.hours, estimated: true };
  return null;
}

function tally(games: StatGame[], keys: (g: StatGame) => string[]): StatRow[] {
  const rows = new Map<string, StatRow>();
  for (const g of games) {
    for (const name of new Set(keys(g))) {
      const row = rows.get(name) ?? { name, games: 0, hours: 0 };
      row.games++;
      row.hours += hoursIn(g)?.hours ?? 0;
      rows.set(name, row);
    }
  }
  return [...rows.values()].sort((a, b) => b.games - a.games || b.hours - a.hours || a.name.localeCompare(b.name));
}

const MOST_PLAYED = 8;

/** Figures for the charts. A game counts once in every group it belongs to. */
export function libraryStats(games: StatGame[]): LibraryStats {
  const finished = games.filter((g) => g.status === "finished");
  const played = games.flatMap((g) => {
    const time = hoursIn(g);
    return time ? [{ slug: g.slug, title: g.title, status: g.status, ...time }] : [];
  });
  const timed = played.filter((g) => g.status === "finished");
  return {
    total: games.length,
    byStatus: STATUSES.map((status) => ({ status, games: games.filter((g) => g.status === status).length })),
    hoursPlayed: played.reduce((sum, g) => sum + g.hours, 0),
    mostPlayed: played.toSorted((a, b) => b.hours - a.hours).slice(0, MOST_PLAYED),
    finished: finished.length,
    hours: timed.reduce((sum, g) => sum + g.hours, 0),
    timed: timed.length,
    byGenre: tally(finished, (g) => g.genres),
    byPlatform: tally(finished, (g) => (g.platform ? [g.platform] : [])),
    byStudio: tally(finished, (g) => g.developers.map(humanize)),
    byPublisher: tally(finished, (g) => g.publishers.map(humanize)),
  };
}

/** "1,234 h" for a stats total. */
export function formatTotalHours(hours: number): string {
  return `${Math.round(hours).toLocaleString("en-US")} h`;
}
