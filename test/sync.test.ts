import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Database } from "../src/db/index.js";
import * as schema from "../src/db/schema.js";
import { MAX_DELETIONS, syncAll } from "../src/sync/sync-engine.js";

// Runs the real migrations and sync against an in-process Postgres and a small vault.

let db: Database;
let root: string;

const write = (rel: string, content: string) => {
  const file = path.join(root, "lib", rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
const move = (from: string, to: string) => fs.renameSync(path.join(root, "lib", from), path.join(root, "lib", to));
const remove = (rel: string) => fs.rmSync(path.join(root, "lib", rel), { recursive: true });
const sync = (options = {}) => syncAll(db, "sen", root, options);

const neva = (extra = "") => `---
class: game
title: Neva
igdb-id: 250621
${extra}game-genre: [Platform]
developer: "[[Nomada-Studio]]"
---
# Synopsis
A story.

## Seasons
Four.

# Mechanics
- [[Dash]]
`;

const game = async (slug: string) => (await db.select().from(schema.games).where(eq(schema.games.slug, slug)))[0];
const entities = async () => (await db.select().from(schema.entities)).map((e) => e.slug);
const usages = async () => (await db.select().from(schema.gameMechanics)).length;
const friendEntry = async () =>
  (
    await db
      .select({ notes: schema.libraryEntries.notesMd, slug: schema.games.slug })
      .from(schema.libraryEntries)
      .innerJoin(schema.users, eq(schema.users.id, schema.libraryEntries.userId))
      .innerJoin(schema.games, eq(schema.games.id, schema.libraryEntries.gameId))
      .where(eq(schema.users.handle, "friend"))
  )[0];

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-"));
  const pg = drizzle({ client: new PGlite(), schema });
  await migrate(pg, { migrationsFolder: "drizzle" });
  db = pg as unknown as Database;

  write("games/Neva.md", neva());
  write("mechanics/Dash.md", "---\nclass: mechanic\n---\n# Definition\nFast.\n\n# Games\n## [[Neva]]\nThrough enemies.\n");
  write("entities/Neva/Mask.md", '---\nclass: enemy\ngame: "[[Neva]]"\nmechanics: ["[[Dash]]"]\n---\n# Description\nDark.\n');
  assert.deepEqual((await sync()).errors, []);

  const [friend] = await db.insert(schema.users).values({ handle: "friend" }).returning();
  await db.insert(schema.libraryEntries).values({ userId: friend.id, gameId: (await game("Neva")).id, notesMd: "mine" });
});

test("a rename with former-names keeps the row, lists, entities and notes", async () => {
  const before = await game("Neva");
  remove("games/Neva.md");
  write("games/Neva-2024.md", neva("former-names: [Neva]\n"));
  const report = await sync();
  assert.deepEqual([report.errors, report.warnings], [[], []]);
  assert.equal((await game("Neva-2024")).id, before.id);
  assert.deepEqual(await friendEntry(), { notes: "mine", slug: "Neva-2024" });
  assert.deepEqual(await entities(), ["Neva-2024/Mask"]);
  const [mask] = await db.select().from(schema.entities);
  assert.deepEqual(mask.formerNames, ["Neva/Mask"]);
  assert.equal(await usages(), 1);
});

test("a rename without former-names is recognised by its IGDB id, and stays recognised", async () => {
  move("games/Neva.md", "games/Neva-2024.md");
  for (let i = 0; i < 2; i++) {
    const report = await sync();
    assert.match(report.warnings.join(), /was called Neva; add it under former-names/);
    assert.equal((await friendEntry()).slug, "Neva-2024");
    assert.deepEqual(await entities(), ["Neva-2024/Mask"]);
    assert.equal(await usages(), 1);
    assert.equal((await db.select().from(schema.games)).length, 1);
  }
});

test("a renamed mechanic keeps its links", async () => {
  remove("mechanics/Dash.md");
  write("mechanics/Air-Dash.md", "---\nclass: mechanic\nformer-names: Dash\n---\n# Definition\nFast.\n");
  assert.deepEqual((await sync()).errors, []);
  const mechanics = await db.select().from(schema.mechanics);
  assert.deepEqual(mechanics.map((m) => m.slug), ["Air-Dash"]);
  assert.equal((await db.select().from(schema.entityMechanics)).length, 1);
  assert.equal(await usages(), 1);
});

test("a game on anyone's list survives losing its file, until it leaves the list", async () => {
  write("games/Hades.md", "---\nclass: game\n---\n");
  await sync();
  const [me] = await db.select().from(schema.users).where(eq(schema.users.handle, "sen"));
  await db.insert(schema.libraryEntries).values({ userId: me.id, gameId: (await game("Hades")).id });
  remove("games/Hades.md");
  remove("games/Neva.md");
  const report = await sync();
  assert.match(report.errors.join(), /Neva: its file is gone but it is on someone's list/);
  assert.equal((await friendEntry()).notes, "mine");
  const hades = await game("Hades");
  assert.ok(hades, "mine counts too");
  await db.delete(schema.libraryEntries).where(eq(schema.libraryEntries.gameId, hades.id));
  await sync();
  assert.equal(await game("Hades"), undefined);
});

for (const [name, breakIt] of [
  ["a typo", (s: string) => s.replace(/^class: \w+/m, "class: gmae")],
  ["bad YAML", (s: string) => s.replace("---\n", "---\nx: [\n")],
  ["a JavaScript header", (s: string) => s.replace("---\n", "---js\n")],
] as const) {
  test(`${name} keeps the last good version of every kind of page`, async () => {
    const snapshot = async () => ({
      games: await db.select().from(schema.games),
      mechanics: await db.select().from(schema.mechanics),
      entities: await db.select().from(schema.entities),
      library: await db.select().from(schema.libraryEntries),
      usages: await db.select().from(schema.gameMechanics),
      developers: await db.select().from(schema.gameDevelopers),
      links: await db.select().from(schema.entityMechanics),
    });
    const before = await snapshot();
    for (const f of ["games/Neva.md", "mechanics/Dash.md", "entities/Neva/Mask.md"]) {
      write(f, breakIt(fs.readFileSync(path.join(root, "lib", f), "utf-8")));
    }
    const report = await sync();
    assert.equal(report.errors.length, 3);
    assert.deepEqual(await snapshot(), before);
  });
}

test("one broken page doesn't blank the pages that link to it", async () => {
  write("mechanics/Dash.md", "---\nclass: oops\n---\n");
  await sync();
  const [dash] = await db.select().from(schema.mechanics).where(and(eq(schema.mechanics.slug, "Dash")));
  assert.equal(dash.definitionMd, "Fast.");
  assert.equal((await db.select().from(schema.entityMechanics)).length, 1);
});

test("sections are read whole, up to the next top-level heading", async () => {
  assert.equal((await game("Neva")).synopsisMd, "A story.\n\n## Seasons\nFour.");
});

test("removing many pages at once needs permission", async () => {
  for (let i = 0; i <= MAX_DELETIONS; i++) write(`games/Game-${i}.md`, "---\nclass: game\n---\n");
  await sync();
  for (let i = 0; i <= MAX_DELETIONS; i++) remove(`games/Game-${i}.md`);
  await assert.rejects(sync(), /would remove 21 pages/);
  assert.ok(await game("Game-0"), "nothing changed");
  assert.equal((await sync({ allowMassDeletion: true })).counts.game.deleted, MAX_DELETIONS + 1);
});
