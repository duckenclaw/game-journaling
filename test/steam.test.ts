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
  const owned = [1, 2, 3, 99].map((appId) => ({ appId, name: `App ${appId}` }));
  const plan = await planList(db, me, owned, [4, 5, 3, 98]);
  assert.deepEqual(plan.changes.map((c) => [c.slug, c.from, c.to]), [
    ["Backlog", "not started", "bought"],
    ["NewOwned", null, "bought"],
    ["NewWish", null, "not started"],
  ]);
  assert.deepEqual([plan.kept, plan.noPage.map((g) => g.appId), plan.wishlistWithoutPage], [2, [99], 1]);

  assert.equal(await applyList(db, me, plan.changes), 3);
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
  assert.equal(await applyList(db, me, plan.changes), 0); // a stale plan changes nothing
});
