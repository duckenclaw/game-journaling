import { and, eq } from "drizzle-orm";
import type { Database } from "../db/index.js";
import * as t from "../db/schema.js";
import type { GameStatus } from "../db/schema.js";
import type { SteamApp } from "./client.js";

// Puts Steam games on someone's list, with the time played: the library as owned, or played after
// two hours, and the wishlist as backlog. What they already said about a game wins, except that a
// backlog game they now own moves on.

/** From here on a game counts as played. */
export const PLAYED_MINUTES = 2 * 60;

export interface ListChange {
  gameId: number;
  slug: string;
  title: string;
  from: GameStatus | null;
  to: GameStatus;
}

export interface Playtime {
  gameId: number;
  minutes: number;
}

export interface ListPlan {
  changes: ListChange[];
  /** Listed as owned, but played for two hours or more. Only changed when asked to. */
  playedOwned: ListChange[];
  /** Games whose time played is new or different, including the ones `changes` adds. */
  playtime: Playtime[];
  /** On the list already, and staying as they are. */
  kept: number;
  /** Library games without a page (not on IGDB, or `npm run steam:pages` hasn't run since). */
  noPage: SteamApp[];
  wishlistWithoutPage: number;
}

export async function planList(db: Database, userId: number, owned: SteamApp[], wishlist: number[]): Promise<ListPlan> {
  const [games, entries] = await Promise.all([
    db.select({ id: t.games.id, slug: t.games.slug, title: t.games.title, steamIds: t.games.steamIds }).from(t.games),
    db.select({ gameId: t.libraryEntries.gameId, status: t.libraryEntries.status, minutes: t.libraryEntries.minutesPlayed }).from(t.libraryEntries).where(eq(t.libraryEntries.userId, userId)),
  ]);
  const byApp = new Map(games.flatMap((g) => g.steamIds.map((app) => [app, g] as const)));
  const current = new Map(entries.map((e) => [e.gameId, e]));

  // Editions of one game share a page, so their times add up.
  const minutes = new Map<number, number>();
  for (const { appId, minutes: m } of owned) {
    const game = byApp.get(appId);
    if (game) minutes.set(game.id, (minutes.get(game.id) ?? 0) + m);
  }

  const wanted = new Map<number, GameStatus>();
  for (const app of wishlist) if (byApp.has(app)) wanted.set(byApp.get(app)!.id, "not started");
  for (const [gameId, m] of minutes) wanted.set(gameId, m >= PLAYED_MINUTES ? "played" : "bought");

  const changes: ListChange[] = [];
  const playedOwned: ListChange[] = [];
  for (const game of games) {
    const to = wanted.get(game.id);
    if (!to) continue;
    const from = current.get(game.id)?.status ?? null;
    const change = { gameId: game.id, slug: game.slug, title: game.title, from, to };
    if (from === null || (from === "not started" && to !== "not started")) changes.push(change);
    else if (from === "bought" && to === "played") playedOwned.push(change);
  }
  const byTitle = (a: ListChange, b: ListChange) => a.title.localeCompare(b.title);
  return {
    changes: changes.sort(byTitle),
    playedOwned: playedOwned.sort(byTitle),
    // A game that was never started has no time to show.
    playtime: [...minutes].filter(([id, m]) => m !== (current.get(id)?.minutes ?? 0)).map(([gameId, m]) => ({ gameId, minutes: m })),
    kept: wanted.size - changes.length,
    noPage: owned.filter((g) => !byApp.has(g.appId)),
    wishlistWithoutPage: wishlist.filter((app) => !byApp.has(app)).length,
  };
}

/** All or nothing. Statuses that changed since the plan was made are left alone. */
export async function applyList(
  db: Database,
  userId: number,
  { changes, playtime }: Pick<ListPlan, "changes" | "playtime">,
): Promise<{ statuses: number; times: number }> {
  return db.transaction(async (tx) => {
    const now = new Map(
      (await tx.select().from(t.libraryEntries).where(eq(t.libraryEntries.userId, userId)).for("update")).map((e) => [e.gameId, e]),
    );
    let statuses = 0;
    for (const { gameId, from, to } of changes) {
      const entry = now.get(gameId);
      if ((entry?.status ?? null) !== from) continue;
      await tx
        .insert(t.libraryEntries)
        .values({ userId, gameId, status: to, platform: "PC" })
        .onConflictDoUpdate({
          target: [t.libraryEntries.userId, t.libraryEntries.gameId],
          set: { status: to, platform: entry?.platform ?? "PC", updatedAt: new Date() },
        });
      statuses++;
    }
    let times = 0;
    for (const { gameId, minutes } of playtime) {
      // updatedAt stays: it says when the owner last changed the entry, and guards open editors.
      const updated = await tx
        .update(t.libraryEntries)
        .set({ minutesPlayed: minutes })
        .where(and(eq(t.libraryEntries.userId, userId), eq(t.libraryEntries.gameId, gameId)))
        .returning({ gameId: t.libraryEntries.gameId });
      times += updated.length;
    }
    return { statuses, times };
  });
}
