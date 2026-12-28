import assert from "node:assert/strict";
import path from "node:path";
import { before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Database } from "../src/db/index.js";
import * as schema from "../src/db/schema.js";
import { setSteamFields } from "../src/generate/markdown-writer.js";
import { skippedApps } from "../src/steam/client.js";
import { applyList, planList } from "../src/steam/import-list.js";
import { igdbGameFor, pageOfEdition, planPages, type IgdbLink } from "../src/steam/match.js";

const pages = [
  { slug: "The-Witcher-2", title: "The Witcher 2", igdbId: 478 },
  { slug: "System-Shock", title: "System Shock", igdbId: 23 },
  { slug: "MK9", title: "Mortal Kombat: Komplete Edition", igdbId: 2977 },
  { slug: "Thief", title: "Thief", igdbId: null },
];
const link = (id: number, name: string, extra: Partial<IgdbLink["game"]> = {}): IgdbLink => ({ appId: 1, game: { id, name, game_type: 0, ...extra } });

test("editions share the game's page, remakes and other games don't", () => {
  const edition = (l: IgdbLink) => pageOfEdition(l, pages)?.slug ?? null;
  assert.equal(edition(link(9, "The Witcher 2 - Enhanced Edition", { game_type: 10, parent_game: 478 })), "The-Witcher-2");
  assert.equal(edition(link(9, "The Witcher 2 VR", { game_type: 11, parent_game: 478 })), null);
  assert.equal(edition(link(9, "System Shock", { game_type: 8, parent_game: 23 })), null);
  assert.equal(edition(link(9, "Metro Redux", { game_type: 9, parent_game: 999 })), null);
});

test("apps lead to the base game, DLC to nothing, and an edition with a page to itself", () => {
  assert.equal(igdbGameFor(link(5, "Dead Island: GOTY", { version_parent: 4 }), pages), 4);
  assert.equal(igdbGameFor(link(2977, "Mortal Kombat: Komplete Edition", { version_parent: 4 }), pages), 2977);
  assert.equal(igdbGameFor(link(5, "Gamedec: Definitive Edition", { game_type: 14, parent_game: 4 }), pages), 4);
  assert.equal(igdbGameFor(link(5, "Some DLC", { game_type: 1 }), pages), null);
});

test("new pages never take another game's name", () => {
  const at = (year: number) => Date.UTC(year, 5, 1) / 1000;
  const plan = planPages(
    [
      { id: 23, name: "System Shock" },
      { id: 50, name: "System Shock", first_release_date: at(2023) },
      { id: 51, name: "Thief", first_release_date: at(2014) },
      { id: 52, name: "Game #1 [Beta]" },
      { id: 53, name: "SYSTEM SHOCK", first_release_date: at(2023) },
    ],
    pages,
  );
  assert.deepEqual(plan.map((p) => [p.slug, p.isNew]), [
    ["System-Shock", false],
    ["System-Shock-2023", true],
    ["Thief", false],
    ["Game-1-Beta", true],
    ["SYSTEM-SHOCK-53", true],
  ]);
});

test("Steam fields are added or replaced, and nothing else changes", () => {
  const file = "---\nclass: game\ntitle: A\ncover: x\ngame-genre:\n  - RPG\n---\n\n# Gameplay\nsteam-id: not a field\n";
  const once = setSteamFields(file, [7], ["Indie", "2D"]);
  assert.equal(once, file.replace("cover: x\n", "cover: x\nsteam-id: 7\nsteam-tags:\n  - Indie\n  - 2D\n"));
  assert.equal(setSteamFields(once, [7, 8], ["RPG"]), file.replace("cover: x\n", "cover: x\nsteam-id: [7, 8]\nsteam-tags:\n  - RPG\n"));
  assert.equal(setSteamFields(file.replaceAll("\n", "\r\n"), [7], ["Indie", "2D"]), once.replaceAll("\n", "\r\n"));
});

test("skipped apps are read strictly", () => {
  process.env.STEAM_SKIP = " 7, 8,";
  assert.deepEqual([...skippedApps()], [7, 8]);
  process.env.STEAM_SKIP = "7 8";
  assert.throws(skippedApps, /STEAM_SKIP/);
  delete process.env.STEAM_SKIP;
  assert.equal(skippedApps().size, 0);
});

let db: Database;
let me: number;
before(async () => {
  const pg = drizzle({ client: new PGlite(), schema });
  await migrate(pg, { migrationsFolder: path.resolve("drizzle") });
  db = pg as unknown as Database;
  me = (await db.insert(schema.users).values({ handle: "sen" }).returning())[0].id;
  const statuses = { Finished: "finished", Backlog: "not started", NewOwned: null, NewWish: null, Wished: "played", Friend: null } as const;
  let app = 1;
  for (const [slug, status] of Object.entries(statuses)) {
    const [g] = await db.insert(schema.games).values({ slug, title: slug, steamIds: [app++, app + 100] }).returning();
    if (status) await db.insert(schema.libraryEntries).values({ userId: me, gameId: g.id, status, platform: "PS5", notesMd: "mine" });
  }
});

test("the list gains new games, and what was already said stays", async () => {
  const owned = [1, 2, 3, 99].map((appId) => ({ appId, name: `App ${appId}`, minutes: 0 }));
  const plan = await planList(db, me, owned, [4, 5, 3, 98]);
  assert.deepEqual(plan.changes.map((c) => [c.slug, c.from, c.to]), [
    ["Backlog", "not started", "bought"],
    ["NewOwned", null, "bought"],
    ["NewWish", null, "not started"],
  ]);
  assert.deepEqual([plan.kept, plan.noPage.map((g) => g.appId), plan.wishlistWithoutPage], [2, [99], 1]);

  assert.deepEqual(await applyList(db, me, plan), { statuses: 3, times: 0 });
  const list = await db
    .select({ slug: schema.games.slug, status: schema.libraryEntries.status, platform: schema.libraryEntries.platform, notes: schema.libraryEntries.notesMd })
    .from(schema.libraryEntries)
    .innerJoin(schema.games, eq(schema.games.id, schema.libraryEntries.gameId))
    .orderBy(schema.games.slug);
  assert.deepEqual(list, [
    { slug: "Backlog", status: "bought", platform: "PS5", notes: "mine" },
    { slug: "Finished", status: "finished", platform: "PS5", notes: "mine" },
    { slug: "NewOwned", status: "bought", platform: "PC", notes: null },
    { slug: "NewWish", status: "not started", platform: "PC", notes: null },
    { slug: "Wished", status: "played", platform: "PS5", notes: "mine" },
  ]);
  assert.equal((await planList(db, me, owned, [4, 5, 3, 98])).changes.length, 0);
  assert.deepEqual(await applyList(db, me, plan), { statuses: 0, times: 0 }); // a stale plan changes nothing
});

test("hours come from Steam, and two of them make a backlog game played", async () => {
  const { libraryEntries: entries, games } = schema;
  const idOf = async (slug: string) => (await db.select().from(games).where(eq(games.slug, slug)))[0].id;
  const list = async () =>
    Object.fromEntries(
      (await db.select().from(entries).innerJoin(games, eq(games.id, entries.gameId)).where(eq(entries.userId, me))).map(({ library_entries: e, games: g }) => [g.slug, e]),
    );
  await db.delete(entries);
  const add = async (slug: string, status: schema.GameStatus, userId = me) =>
    db.insert(entries).values({ userId, gameId: await idOf(slug), status, notesMd: "mine" });
  await add("Finished", "finished");
  await add("Backlog", "not started");
  await add("NewOwned", "not started");
  await add("NewWish", "bought");
  const friend = (await db.insert(schema.users).values({ handle: "friend" }).returning())[0].id;
  await add("Backlog", "not started", friend);
  const before = await list();

  const owned = [[1, 3000], [2, 60], [103, 60], [3, 119], [4, 600], [5, 600], [6, 0]].map(([appId, minutes]) => ({ appId, name: "", minutes }));
  const plan = await planList(db, me, owned, []);
  assert.deepEqual(plan.changes.map((c) => [c.slug, c.to]), [
    ["Backlog", "played"], // an hour in each of two editions
    ["Friend", "bought"],
    ["NewOwned", "bought"], // a minute short
    ["Wished", "played"],
  ]);
  assert.deepEqual(plan.playedOwned.map((c) => c.slug), ["NewWish"]);
  assert.deepEqual(await applyList(db, me, plan), { statuses: 4, times: 5 });

  const after = await list();
  assert.deepEqual(Object.entries(after).map(([slug, e]) => [slug, e.status, e.minutesPlayed]).sort(), [
    ["Backlog", "played", 120],
    ["Finished", "finished", 3000],
    ["Friend", "bought", null],
    ["NewOwned", "bought", 119],
    ["NewWish", "bought", 600],
    ["Wished", "played", 600],
  ]);
  assert.equal(after.Backlog.notesMd, "mine");
  assert.deepEqual(after.Finished.updatedAt, before.Finished.updatedAt); // an open editor can still save
  const [theirs] = await db.select().from(entries).where(eq(entries.userId, friend));
  assert.deepEqual([theirs.status, theirs.minutesPlayed], ["not started", null]);

  await applyList(db, me, { changes: plan.playedOwned, playtime: [] });
  assert.equal((await list()).NewWish.status, "played");
  const again = await planList(db, me, owned.map((g) => (g.appId === 1 ? { ...g, minutes: 3060 } : g)), []);
  assert.deepEqual([again.changes, again.playedOwned, again.playtime.map((p) => p.minutes)], [[], [], [3060]]);
});
