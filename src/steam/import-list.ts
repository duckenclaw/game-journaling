import { eq } from "drizzle-orm";
import type { Database } from "../db/index.js";
import * as t from "../db/schema.js";
import type { GameStatus } from "../db/schema.js";
import type { SteamApp } from "./client.js";

// Puts Steam games on someone's list: the library as owned, the wishlist as backlog. What they
// already said about a game wins, except that a backlog game they now own becomes owned.

export interface ListChange {
  gameId: number;
  slug: string;
  title: string;
  from: GameStatus | null;
  to: GameStatus;
}

export interface ListPlan {
  changes: ListChange[];
  /** On the list already, and staying as they are. */
  kept: number;
  /** Library games without a page (not on IGDB, or `npm run steam:pages` hasn't run since). */
  noPage: SteamApp[];
  wishlistWithoutPage: number;
}

export async function planList(db: Database, userId: number, owned: SteamApp[], wishlist: number[]): Promise<ListPlan> {
  const [games, entries] = await Promise.all([
    db.select({ id: t.games.id, slug: t.games.slug, title: t.games.title, steamIds: t.games.steamIds }).from(t.games),
    db.select({ gameId: t.libraryEntries.gameId, status: t.libraryEntries.status }).from(t.libraryEntries).where(eq(t.libraryEntries.userId, userId)),
  ]);
  const byApp = new Map(games.flatMap((g) => g.steamIds.map((app) => [app, g] as const)));
  const current = new Map(entries.map((e) => [e.gameId, e.status]));

  const wanted = new Map<number, GameStatus>();
  for (const app of wishlist) if (byApp.has(app)) wanted.set(byApp.get(app)!.id, "not started");
  for (const { appId } of owned) if (byApp.has(appId)) wanted.set(byApp.get(appId)!.id, "bought");

  const changes: ListChange[] = [];
  for (const game of games) {
    const to = wanted.get(game.id);
    if (!to) continue;
    const from = current.get(game.id) ?? null;
    if (from === null || (from === "not started" && to === "bought")) {
      changes.push({ gameId: game.id, slug: game.slug, title: game.title, from, to });
    }
  }
  return {
    changes: changes.sort((a, b) => a.title.localeCompare(b.title)),
    kept: wanted.size - changes.length,
    noPage: owned.filter((g) => !byApp.has(g.appId)),
    wishlistWithoutPage: wishlist.filter((app) => !byApp.has(app)).length,
  };
}

/** All or nothing. Entries that changed since the plan was made are left alone. */
export async function applyList(db: Database, userId: number, changes: ListChange[]): Promise<number> {
  return db.transaction(async (tx) => {
    const now = new Map(
      (await tx.select().from(t.libraryEntries).where(eq(t.libraryEntries.userId, userId)).for("update")).map((e) => [e.gameId, e]),
    );
    let applied = 0;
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
      applied++;
    }
    return applied;
  });
}
