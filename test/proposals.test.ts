import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { appTokens, readPrivateKey } from "../src/content/github-app.js";
import type { GitHubConfig } from "../src/content/github.js";
import type { Database } from "../src/db/index.js";
import * as schema from "../src/db/schema.js";
import {
  askForChange,
  close,
  countOpen,
  getProposal,
  isOutdated,
  MAX_OPEN,
  openQueue,
  originalText,
  propose,
  proposedText,
  publish,
  refreshProposals,
  revise,
} from "../src/proposals/proposals.js";
import { FakeGitHub } from "./fake-github.js";

const cfg: GitHubConfig = { token: async () => "t", repo: "o/r", branch: "main" };
const NEVA = "lib/games/Neva.md";
const ann = { id: 2, login: "ann", name: "Ann", email: "7+ann@users.noreply.github.com" };
const me = { name: "Sen", email: "1+duckenclaw@users.noreply.github.com" };

let db: Database;
let github: FakeGitHub;
const realFetch = globalThis.fetch;

before(async () => {
  const pg = drizzle({ client: new PGlite(), schema });
  await migrate(pg, { migrationsFolder: "drizzle" });
  db = pg as unknown as Database;
  globalThis.fetch = (async (url: string, init?: RequestInit) => github.answer(String(url), init)) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});
beforeEach(async () => {
  github = new FakeGitHub({ [NEVA]: "old\n", "lib/games/Hades.md": "hades\n" });
  await db.execute(sql`truncate ${schema.users}, ${schema.proposals} restart identity cascade`);
  await db.insert(schema.users).values([{ handle: "sen", githubLogin: "duckenclaw" }, { handle: "ann", githubLogin: "ann" }]);
});

const onMain = (file: string) => github.main().files.get(file) ?? null;
const edit = (content: string, name = "Neva", summary = "") => {
  const path = `lib/games/${name}.md`;
  return { address: `games/${name}`, title: name, summary, file: { path, content, base: onMain(path) } };
};
const send = (content: string, name?: string, summary?: string) => propose(db, cfg, ann, edit(content, name, summary), "https://wiki.test");
const look = async (id: number) => (await getProposal(db, id))!;
const approve = async (id: number, seenHead?: string, check: () => string[] = () => []) =>
  publish(db, cfg, id, { seenHead: seenHead ?? (await look(id)).headSha, reviewerId: 1, current: onMain, check });

test("a proposal leaves the site alone until it is published, and is credited to its author", async () => {
  const id = await send("new\n", "Neva", "fix a typo");
  assert.equal(onMain(NEVA), "old\n");
  assert.equal(github.pulls[0].title, "Edit Neva: fix a typo");
  const p = await look(id);
  assert.equal(await proposedText(cfg, p), "new\n");
  assert.equal(await originalText(cfg, p), "old\n");

  await approve(id);
  assert.equal(onMain(NEVA), "new\n");
  assert.equal(onMain("lib/games/Hades.md"), "hades\n");
  const [, head] = github.main().parents;
  assert.deepEqual(github.commits.get(head)!.author, { name: "Ann", email: ann.email });
  assert.equal((await look(id)).state, "merged");
  assert.deepEqual([...github.branches.keys()], ["main"]);
});

test("a new page can be proposed", async () => {
  const id = await send("fresh\n", "Celeste");
  assert.equal((await look(id)).isNew, true);
  assert.equal(await originalText(cfg, await look(id)), "");
  await approve(id);
  assert.equal(onMain("lib/games/Celeste.md"), "fresh\n");
});

test("only what was reviewed can be published", async () => {
  const id = await send("harmless\n");
  const seen = (await look(id)).headSha;
  await revise(db, cfg, id, seen, ann, edit("something else\n"));
  await assert.rejects(approve(id, seen), /changed while you were reading/);
  // Also when the change was made on GitHub and the site hasn't heard of it.
  const now = (await look(id)).headSha;
  github.push({ [NEVA]: "sneaky\n" }, (await look(id)).branch);
  await assert.rejects(approve(id, now), /changed while you were reading/);
  assert.equal(onMain(NEVA), "old\n");
});

test("extra files in the branch, and pages the check refuses, are not published", async () => {
  const id = await send("new\n");
  await assert.rejects(approve(id, undefined, () => ["no HTML"]), /no HTML/);
  github.push({ "lib/games/Hades.md": "vandalised\n" }, (await look(id)).branch);
  await refreshProposals(db, cfg);
  await assert.rejects(approve(id), /also changes other files/);
  assert.equal(onMain("lib/games/Hades.md"), "hades\n");
});

test("a proposal that fell behind is refused, then published once brought up to date", async () => {
  const id = await send("anns\n");
  github.push({ [NEVA]: "theirs\n" });
  assert.ok(isOutdated(await look(id), onMain(NEVA)));
  await assert.rejects(approve(id), /page changed since/);
  await revise(db, cfg, id, (await look(id)).headSha, me, edit("both\n"));
  await approve(id);
  assert.equal(onMain(NEVA), "both\n");
});

test("two people can't overwrite each other's change to a proposal", async () => {
  const id = await send("one\n");
  const seen = (await look(id)).headSha;
  await revise(db, cfg, id, seen, me, edit("two\n"));
  await assert.rejects(revise(db, cfg, id, seen, ann, edit("three\n")), /changed while you were editing/);
  assert.equal(await proposedText(cfg, await look(id)), "two\n");
});

test("one open proposal per page and a limit for all, also when sent at the same moment", async () => {
  const twice = await Promise.allSettled([send("a\n"), send("b\n")]);
  assert.deepEqual(twice.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  await Promise.allSettled(Array.from({ length: 8 }, (_, i) => send("x\n", `Game${i}`)));
  assert.equal(await countOpen(db, 2), MAX_OPEN);
  assert.equal(github.pulls.length, MAX_OPEN);
  await assert.rejects(send("x\n", "More"), /5 proposals waiting/);
  // One that was dealt with on GitHub makes room.
  github.close(1);
  await send("x\n", "More");
});

test("declining keeps the reason, asking for a change keeps it open", async () => {
  const id = await send("new\n");
  await askForChange(db, cfg, id, { reviewerId: 1, note: "Add a source" });
  assert.equal((await look(id)).note, "Add a source");
  assert.equal((await look(id)).state, "open");
  await revise(db, cfg, id, (await look(id)).headSha, ann, edit("newer\n"));
  assert.equal((await look(id)).note, null); // answered

  await close(db, cfg, id, { reviewerId: 1, note: "Copied text" });
  const p = await look(id);
  assert.deepEqual([p.state, p.note, p.reviewer], ["closed", "Copied text", "duckenclaw"]);
  assert.deepEqual(github.comments.map((c) => c.body), ["Add a source", "Copied text"]);
  await assert.rejects(approve(id), /already closed/);
  await send("again\n"); // the page is free for another try
});

test("what happens on GitHub reaches the site", async () => {
  const merged = await send("new\n");
  const closed = await send("x\n", "Hades");
  github.merge(1);
  github.close(2);
  github.branches.set("their-branch", github.branches.get("main")!);
  github.pulls.push({ number: 3, title: "By hand", body: "", branch: "their-branch", head: "x", state: "open", merged: false });
  const others = await refreshProposals(db, cfg);
  assert.deepEqual(others.map((p) => p.title), ["By hand"]);
  assert.deepEqual([(await look(merged)).state, (await look(closed)).state], ["merged", "closed"]);
  await assert.rejects(approve(merged), /already published/);
});

test("the queue shows who has been published before", async () => {
  await approve(await send("new\n"));
  await send("x\n", "Hades");
  assert.deepEqual((await openQueue(db)).map((p) => [p.address, p.author?.login, p.publishedBefore]), [["games/Hades", "ann", 1]]);
});

test("a summary can't notify people or close issues", async () => {
  await send("new\n", "Neva", "thanks @torvalds,\nfixes #1");
  assert.doesNotMatch(github.pulls[0].title, /@t|#1|\n/);
  assert.doesNotMatch(github.commits.get(github.branches.get(github.pulls[0].branch)!)!.message, /@t|#1/);
});

test("if GitHub refuses the merge, nothing is marked as published", async () => {
  const id = await send("new\n");
  const { headSha } = await look(id);
  const answer = github.answer.bind(github);
  github.answer = (url, init) => (init?.method === "PUT" ? Response.json({ message: "Repository rule violations found" }, { status: 405 }) : answer(url, init));
  await assert.rejects(approve(id, headSha), /allowed to bypass the rule/);
  assert.equal((await look(id)).state, "open");
});

test("an author who leaves takes only their name along", async () => {
  const id = await send("new\n");
  await db.delete(schema.users).where(eq(schema.users.id, 2));
  assert.equal((await look(id)).author, null);
});

test("the App signs in with its key and keeps its token while it lasts", async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
  for (const written of [pem, pem.replaceAll("\n", "\\n"), Buffer.from(pem).toString("base64")]) assert.equal(readPrivateKey(written).trim(), pem.trim());

  const token = appTokens({ appId: "42", privateKey: pem }, "o/r");
  assert.deepEqual(await Promise.all([token(), token()]), ["app-token-1", "app-token-1"]);
  assert.equal(await token(), "app-token-1");
  const [head, claims, signature] = github.tokens[0].replace("Bearer ", "").split(".");
  assert.ok(crypto.verify("RSA-SHA256", Buffer.from(`${head}.${claims}`), publicKey, Buffer.from(signature, "base64url")));
  assert.equal(JSON.parse(Buffer.from(claims, "base64url").toString()).iss, "42");
});
