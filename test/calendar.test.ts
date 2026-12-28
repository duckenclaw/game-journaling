import assert from "node:assert/strict";
import crypto from "node:crypto";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { connect, readServiceAccount } from "../src/calendar/google.js";
import { applyReleases, planReleases, releaseTitle, upcomingReleases } from "../src/calendar/releases.js";
import type { Database } from "../src/db/index.js";
import * as schema from "../src/db/schema.js";
import type { IgdbGame } from "../src/igdb/types.js";
import { EMAIL, FakeGoogle } from "./fake-google.js";

const { games, libraryEntries: entries, users } = schema;
const NOW = "2027-01-10";
const CALENDAR = "releases@group.calendar.google.com";
const privateKey = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;
const account = { email: EMAIL, privateKey };

const realFetch = globalThis.fetch;
let google: FakeGoogle;
let db: Database;
let me: number;
let igdb: Map<number, IgdbGame>;

const seconds = (date: string) => Date.parse(`${date}T00:00:00Z`) / 1000;
const dated = (id: number, date: string, human: string): [number, IgdbGame] => [
  id,
  { id, name: `IGDB ${id}`, first_release_date: seconds(date), release_dates: [{ id, date: seconds(date), human }] },
];

before(async () => {
  const pg = drizzle({ client: new PGlite(), schema });
  await migrate(pg, { migrationsFolder: path.resolve("drizzle") });
  db = pg as unknown as Database;
});
after(() => {
  globalThis.fetch = realFetch;
});

beforeEach(async () => {
  google = new FakeGoogle();
  globalThis.fetch = async (input, init) => google.answer(String(input), init) ?? assert.fail(`unexpected request: ${input}`);
  await db.delete(entries);
  await db.delete(games);
  await db.delete(users);
  me = (await db.insert(users).values({ handle: "sen" }).returning())[0].id;
  await list("Soon", 1, "not started");
  await list("Vague", 2, "not started");
  await list("Out", 3, "not started");
  await list("Undated", 4, "not started");
  await list("Preordered", 5, "bought");
  await list("Tabletop", null, "not started");
  igdb = new Map([dated(1, "2027-02-01", "Feb 01, 2027"), dated(2, "2027-12-31", "2027"), dated(3, "2020-05-05", "May 05, 2020"), [4, { id: 4, name: "Undated" }], dated(5, "2027-03-03", "Mar 03, 2027")]);
});

async function list(slug: string, igdbId: number | null, status: schema.GameStatus) {
  const [g] = await db.insert(games).values({ slug, title: slug, igdbId }).returning();
  await db.insert(entries).values({ userId: me, gameId: g.id, status });
}
const entryOf = async (slug: string) => and(eq(entries.userId, me), eq(entries.gameId, (await db.select().from(games).where(eq(games.slug, slug)))[0].id));

const calendar = () => connect(CALENDAR, account);
const plan = () => planReleases(db, me, { calendar: calendar(), fetchGames: async (ids) => ids.flatMap((id) => igdb.get(id) ?? []), siteUrl: "https://wiki.test", now: NOW });
const update = async () => applyReleases(calendar(), (await plan()).changes);
const live = () => [...google.events.values()].filter((e) => e.status !== "cancelled").map((e) => [e.summary, e.start.date, e.end.date]);
const brief = (changes: { action: string; title: string }[]) => changes.map((c) => `${c.action} ${c.title}`);

test("unreleased backlog games become all-day events, once", async () => {
  const first = await plan();
  assert.deepEqual(brief(first.changes), ["add Soon", "add Vague"]);
  assert.deepEqual(first.undated.map((g) => g.slug), ["Undated"]);
  assert.deepEqual(await update(), { added: 2, updated: 0, removed: 0, errors: [] });
  assert.deepEqual(live(), [
    ["Soon", "2027-02-01", "2027-02-02"],
    ["Vague (2027, date TBA)", "2027-12-31", "2028-01-01"],
  ]);
  assert.equal(google.events.get("gamerelease1")!.description, "https://wiki.test/games/Soon");
  const again = await plan();
  assert.deepEqual([again.changes, again.scheduled.map((g) => g.slug)], [[], ["Soon", "Vague"]]);
});

test("events follow IGDB, and lose their place without a date", async () => {
  await update();
  igdb = new Map([...igdb, dated(1, "2027-04-01", "Apr 01, 2027"), [2, { id: 2, name: "Vague", release_dates: [{ id: 2, human: "TBD" }] }]]);
  const { changes } = await plan();
  assert.deepEqual(changes.map((c) => [c.action, c.from, c.to]), [
    ["update", "2027-02-01", "2027-04-01"],
    ["remove", "2027-12-31", null],
  ]);
  await update();
  assert.deepEqual(live(), [["Soon", "2027-04-01", "2027-04-02"]]);
});

test("a preorder keeps its event, a game off the list doesn't, and other events are left alone", async () => {
  await update();
  google.events.set("birthday", { id: "birthday", status: "confirmed", summary: "Birthday", start: { date: "2027-06-01" }, end: { date: "2027-06-02" } });
  google.events.set("gamerelease99", { id: "gamerelease99", status: "confirmed", summary: "Played long ago", start: { date: "2026-01-01" }, end: { date: "2026-01-02" } });
  await db.update(entries).set({ status: "bought" }).where(await entryOf("Soon"));
  await db.delete(entries).where(await entryOf("Vague"));
  assert.deepEqual(brief((await plan()).changes), ["remove Vague (2027, date TBA)"]);
  await update();
  assert.deepEqual(live().map(([title]) => title), ["Soon", "Birthday", "Played long ago"]);
});

test("released games stay in the calendar", async () => {
  await update();
  google.events.get("gamerelease1")!.start.date = "2027-01-01";
  igdb = new Map([...igdb, dated(1, "2027-01-01", "Jan 01, 2027")]);
  assert.deepEqual((await plan()).changes, []);
});

test("an event deleted by hand stays deleted until it is asked for", async () => {
  await update();
  google.events.get("gamerelease1")!.status = "cancelled";
  const { changes, deleted } = await plan();
  assert.deepEqual([changes, brief(deleted)], [[], ["add Soon"]]);
  assert.deepEqual(await applyReleases(calendar(), deleted), { added: 1, updated: 0, removed: 0, errors: [] });
  assert.equal(live().length, 2);
});

test("games IGDB doesn't answer for are left as they are, and so is the calendar of an empty list", async () => {
  await update();
  igdb.delete(1);
  const { changes, unknown } = await plan();
  assert.deepEqual([changes, unknown.map((g) => g.slug)], [[], ["Soon"]]);
  await db.delete(entries);
  await assert.rejects(plan, /list is empty/);
});

test("a passing failure is tried again, and one bad event doesn't stop the rest", async () => {
  const { changes } = await plan();
  google.failures = [{ status: 403, reason: "rateLimitExceeded" }];
  assert.equal((await applyReleases(calendar(), changes.slice(0, 1))).added, 1);
  google.failures = [{ status: 400, reason: "invalid" }];
  const result = await applyReleases(calendar(), [{ ...changes[1], title: "Bad" }, changes[1]]);
  assert.deepEqual([result.added, result.errors], [1, ["Bad: Google Calendar answered 400: invalid"]]);
});

test("setup mistakes say what to do, and never show the key", async () => {
  await assert.rejects(connect("other@group.calendar.google.com", account).list(), new RegExp(`share the calendar with ${EMAIL}`));
  await assert.rejects(connect(CALENDAR, { ...account, email: "who@else" }).list(), /refused the service account key \(Invalid JWT\)/);
  google.failures = [{ status: 403, reason: "accessNotConfigured" }];
  await assert.rejects(calendar().list(), /API isn't enabled/);
  google.failures = [{ status: 403, reason: "requiredAccessLevel" }];
  await assert.rejects(calendar().remove("gamerelease1"), /Make changes to events/);

  const file = JSON.stringify({ client_email: EMAIL, private_key: privateKey });
  assert.deepEqual(readServiceAccount(` ${file}\n`), account);
  assert.deepEqual(readServiceAccount(Buffer.from(file).toString("base64")), account);
  assert.throws(() => readServiceAccount('{"private_key": SECRET'), (e: Error) => /valid JSON/.test(e.message) && !e.message.includes("SECRET"));
  assert.throws(() => readServiceAccount("{}"), /client_email/);
});

test("titles and the overview say when a date isn't exact", async () => {
  assert.equal(releaseTitle("Fable", "day", "Nov 19, 2027"), "Fable");
  assert.equal(releaseTitle("Fable", "quarter", "Q4 2027"), "Fable (Q4 2027, date TBA)");
  await db.update(games).set({ release: "2027-12-31", releasePrecision: "year", releaseHuman: "2027" }).where(eq(games.slug, "Vague"));
  await db.update(games).set({ release: "2027-02-01", releasePrecision: "day" }).where(eq(games.slug, "Soon"));
  await db.update(games).set({ release: "2020-05-05" }).where(eq(games.slug, "Out"));
  assert.deepEqual((await upcomingReleases(db, me, NOW)).map((g) => [g.slug, g.vague]), [["Soon", null], ["Vague", "2027"]]);
});
