import { humanize } from "./format";

export interface StatRow {
  name: string;
  games: number;
  /** Sum of the time estimates the group's games have; games without one add nothing. */
  hours: number;
}

export interface LibraryStats {
  finished: number;
  hours: number;
  /** Finished games that have a time estimate, so the reader can tell how complete `hours` is. */
  timed: number;
  byGenre: StatRow[];
  byPlatform: StatRow[];
  byStudio: StatRow[];
  byPublisher: StatRow[];
}

interface StatGame {
  status: string | null;
  hours: number | null;
  platform: string | null;
  genres: string[];
  developers: string[];
  publishers: string[];
}

function tally(games: StatGame[], keys: (g: StatGame) => string[]): StatRow[] {
  const rows = new Map<string, StatRow>();
  for (const g of games) {
    for (const name of new Set(keys(g))) {
      const row = rows.get(name) ?? { name, games: 0, hours: 0 };
      row.games++;
      row.hours += g.hours ?? 0;
      rows.set(name, row);
    }
  }
  return [...rows.values()].sort((a, b) => b.games - a.games || b.hours - a.hours || a.name.localeCompare(b.name));
}

/** Progress figures over the finished games. A game counts once in every group it belongs to. */
export function libraryStats(games: StatGame[]): LibraryStats {
  const finished = games.filter((g) => g.status === "finished");
  const timed = finished.filter((g) => g.hours != null);
  return {
    finished: finished.length,
    hours: timed.reduce((sum, g) => sum + g.hours!, 0),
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
