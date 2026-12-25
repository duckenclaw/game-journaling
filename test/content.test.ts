import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { parseFrontmatter } from "../src/content/frontmatter.js";
import { blobSha, commitFiles } from "../src/content/github.js";
import { StagedIO } from "../src/content/io.js";
import { emptyGameData, writeIgdbGameFiles } from "../src/generate/game-files.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("headers other than YAML are refused, and never run", () => {
  for (const language of ["js", " js", "javascript", "JS", "json", "coffee", "\tjs"]) {
    const raw = `---${language}\n(globalThis.pwned = true, { class: "game" })\n---\nbody`;
    assert.throws(() => parseFrontmatter(raw), /only YAML/, language);
    assert.throws(() => parseFrontmatter(`\uFEFF${raw}`), /only YAML/, `BOM ${language}`);
    assert.throws(() => parseFrontmatter(raw.replaceAll("\n", "\r\n")), /only YAML/, `CRLF ${language}`);
  }
  assert.equal((globalThis as { pwned?: boolean }).pwned, undefined);
});

test("YAML headers still parse, and a broken one fails every time", () => {
  assert.deepEqual(parseFrontmatter("---\nclass: game\n---\nbody"), { data: { class: "game" }, content: "body" });
  assert.deepEqual(parseFrontmatter("no header").data, {});
  for (let i = 0; i < 2; i++) assert.throws(() => parseFrontmatter("---\na: [\n---\n"));
});

function vault(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-"));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  return root;
}

test("a new game file ends with a Mechanics section, and holds nothing personal", () => {
  const io = new StagedIO(vault({}));
  writeIgdbGameFiles("Neva", emptyGameData("Neva"), io);
  const headings = io.read("lib/games/Neva.md")!.match(/^#+ .+$/gm);
  assert.deepEqual(headings, ["# Gameplay", "# Synopsis", "# Mechanics"]);
  assert.doesNotMatch(io.read("lib/games/Neva.md")!, /^(status|platform):/m);
});

test("regenerating keeps everything written, wherever Mechanics was", () => {
  const mechanics = "# Mechanics\n- [[Dash]]\n\n## [[Air-Jump]]\nTwice.";
  const review = "# Review\nGood.\n\n## Notes\n- a note";
  for (const body of [`${mechanics}\n\n${review}`, `${review}\n\n${mechanics}`]) {
    const io = new StagedIO(
      vault({ "lib/games/Neva.md": `---\nclass: game\nformer-names: [Old-Neva]\n---\n\n# Gameplay\nold import\n\n${body}\n` }),
    );
    writeIgdbGameFiles("Neva", { ...emptyGameData("Neva"), summary: "new import" }, io);
    const out = io.read("lib/games/Neva.md")!;
    assert.ok(out.includes(`${mechanics}\n\n${review}`), out);
    assert.ok(out.includes("new import") && !out.includes("old import"));
    assert.deepEqual(parseFrontmatter(out).data["former-names"], ["Old-Neva"]);
  }
});

test("blob ids match Git's", () => {
  assert.equal(blobSha("hello\n"), "ce013625030ba8dba906f756967f9e9ca394464a");
});

/** A GitHub where someone else's push lands between our commit and moving the branch. */
function fakeGitHub(first: Record<string, string>, afterPush: Record<string, string>) {
  let pushed = false;
  const writes: string[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const route = String(url).split("/git/")[1];
    const files = pushed ? afterPush : first;
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (init.method === "PATCH") {
      if (!pushed) {
        pushed = true;
        return reply({ message: "not a fast forward" }, 422);
      }
      writes.push(route);
      return reply({});
    }
    if (route.startsWith("ref/")) return reply({ object: { sha: pushed ? "head2" : "head1" } });
    if (route.startsWith("trees/")) {
      return reply({ truncated: false, tree: Object.entries(files).map(([p, c]) => ({ path: p, sha: blobSha(c) })) });
    }
    if (route.startsWith("commits/")) return reply({ tree: { sha: "tree" } });
    return reply({ sha: "new" });
  }) as typeof fetch;
  return writes;
}

const cfg = { token: async () => "t", repo: "o/r", branch: "main" };
const edit = [{ path: "lib/a.md", content: "mine", base: "original" }];

test("a push to another file doesn't block a save", async () => {
  const writes = fakeGitHub({ "lib/a.md": "original" }, { "lib/a.md": "original", "lib/b.md": "theirs" });
  assert.equal(await commitFiles(cfg, edit, "m"), "new");
  assert.equal(writes.length, 1);
});

test("a push to the same file stops the save instead of being overwritten", async () => {
  const writes = fakeGitHub({ "lib/a.md": "original" }, { "lib/a.md": "theirs" });
  await assert.rejects(commitFiles(cfg, edit, "m"), /lib\/a\.md changed while you were editing/);
  assert.equal(writes.length, 0);
});

test("creating a page that someone just created stops too", async () => {
  fakeGitHub({ "lib/a.md": "theirs" }, {});
  await assert.rejects(commitFiles(cfg, [{ ...edit[0], base: null }], "m"), /changed while/);
});
