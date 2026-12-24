import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Database } from "../src/db/index.js";
import * as schema from "../src/db/schema.js";
import { exportList, getEntry, listToMarkdown, removeEntry, restoreList, saveEntry, setEntryFields } from "../src/library/entries.js";
import { syncAll } from "../src/sync/sync-engine.js";

let db: Database;
let root: string;
let me: number;

const write = (rel: string, content: string) => {
  const file = path.join(root, "lib", rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
const neva = (status: string, body = "# Review\nLovely.\n\n## Notes\n- a note") =>
  `---\nclass: game\ntitle: Neva\nigdb-id: 1\n${status}platform: PS5\n---\n${body}\n`;
const sync = () => syncAll(db, "sen", root);
const entry = async (slug = "Neva") => (await getEntry(db, me, slug))!;

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-"));
  const pg = drizzle({ client: new PGlite(), schema });
  await migrate(pg, { migrationsFolder: "drizzle" });
  db = pg as unknown as Database;
  write("games.csv", "name,status,platform,notes\nMagicka,bought,PC,co-op\n");
  write("games/Neva.md", neva("status: played\n"));
  await sync();
  me = (await db.select().from(schema.users))[0].id;
});

test("a game's first sync fills in the entry from its file or CSV row", async () => {
  const { entry: e } = await entry();
  assert.deepEqual([e!.status, e!.platform, e!.reviewMd, e!.notesMd], ["played", "PS5", "Lovely.", "- a note"]);
  assert.equal((await entry("Magicka")).entry!.status, "bought");
});

test("later syncs never touch the list, even when the fields leave the files", async () => {
  const before = await db.select().from(schema.libraryEntries);
  write("games/Neva.md", neva("status: finished\n", "# Review\nChanged."));
  await sync();
  assert.deepEqual(await db.select().from(schema.libraryEntries), before);
  write("games/Neva.md", "---\nclass: game\ntitle: Neva\nigdb-id: 1\n---\n");
  await sync();
  assert.deepEqual(await db.select().from(schema.libraryEntries), before);
});

test("a game taken off the list stays off", async () => {
  await removeEntry(db, me, (await entry()).game.id);
  await sync();
  assert.equal((await entry()).entry, null);
});

test("saving replaces the entry and refuses to overwrite a newer one", async () => {
  const { game, version } = await entry();
  const input = { status: "finished" as const, platform: " PC ", reviewMd: "a\r\nb\n", notesMd: "" };
  await saveEntry(db, me, game.id, input, version);
  const saved = await entry();
  assert.deepEqual([saved.entry!.status, saved.entry!.platform, saved.entry!.reviewMd, saved.entry!.notesMd], ["finished", "PC", "a\nb", null]);
  await assert.rejects(saveEntry(db, me, game.id, { ...input, notesMd: "old tab" }, version), /changed somewhere else/);
  assert.equal((await entry()).entry!.notesMd, null);
});

test("changing the status keeps the review, notes and platform", async () => {
  await setEntryFields(db, me, (await entry()).game.id, { status: "finished" });
  const { entry: e } = await entry();
  assert.deepEqual([e!.status, e!.platform, e!.reviewMd, e!.notesMd], ["finished", "PS5", "Lovely.", "- a note"]);
});

test("an export restores everything, also after a rename", async () => {
  const list = JSON.parse(JSON.stringify(await exportList(db, "sen")));
  const before = await db.select().from(schema.libraryEntries);
  assert.match(listToMarkdown(list), /## Neva\n\nStatus: played · PS5\n\n### Review\nLovely\.\n\n### Notes\n- a note/);

  await db.delete(schema.libraryEntries);
  assert.deepEqual(await restoreList(db, list), { restored: 2, missing: [] });
  const byGame = (rows: typeof before) => rows.toSorted((a, b) => a.gameId - b.gameId);
  assert.deepEqual(
    byGame(await db.select().from(schema.libraryEntries)).map((e) => ({ ...e, updatedAt: +e.updatedAt })),
    byGame(before).map((e) => ({ ...e, updatedAt: +e.updatedAt })),
  );

  await db.update(schema.games).set({ slug: "Neva-2024" }).where(eq(schema.games.slug, "Neva"));
  list.entries.push({ ...list.entries[0], game: "Gone", igdbId: null });
  assert.deepEqual((await restoreList(db, list)).missing, ["Gone"]);
  await assert.rejects(restoreList(db, { entries: [{}] }));
});
