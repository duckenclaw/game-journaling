import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import * as tar from "tar";
import { checkContent, listFiles } from "../src/content/check.js";
import { downloadContent } from "../src/content/github.js";
import { StagedIO } from "../src/content/io.js";
import { entityFileContent, mechanicFileContent } from "../src/content/templates.js";
import { emptyGameData, writeIgdbGameFiles } from "../src/generate/game-files.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const good: Record<string, string> = {
  "README.md": "Hi",
  ".github/workflows/check.yml": "on: push",
  "lib/games/Neva.md": "---\nclass: game\ntitle: Neva\nigdb-id: 250621\nrelease: 2024-10-15\n---\n# Synopsis\nA **story**.\n\n# Mechanics\n<!-- a comment -->\n- [[Dash]]\n",
  "lib/mechanics/Dash.md": "---\nclass: mechanic\ncategory: player-move\n---\n# Definition\nQuick.\n",
  "lib/entities/Neva/Mask.md": '---\nclass: enemy\ngame: "[[Neva]]"\nmechanics: ["[[Dash]]"]\n---\n# Description\nDark.\n',
};

function pages(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pages-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  return root;
}
const messages = (root: string, options = {}) => checkContent(root, listFiles(root), options).errors.map((e) => `${e.file}: ${e.message}`);
const checkFiles = (files: Record<string, string>) => messages(pages({ ...good, ...files }));

test("good pages pass, and so do pages made by the site's own forms", () => {
  assert.deepEqual(checkFiles({}), []);
  const io = new StagedIO(pages(good));
  writeIgdbGameFiles("Hades", { ...emptyGameData("Hades"), developers: ["Supergiant Games"] } as never, io);
  io.write("lib/mechanics/Air-Jump.md", mechanicFileContent({ title: "Air Jump", category: "player-move", definition: "Twice." }, io));
  io.write("lib/entities/Neva/Big-Mask.md", entityFileContent({ kind: "boss", title: "Big Mask", gameSlug: "Neva", variantOf: "Mask" }, io));
  assert.deepEqual(checkFiles(Object.fromEntries(io.changes)), []);
});

test("each kind of mistake is reported, and only once", () => {
  const cases: [string, string, RegExp][] = [
    ["lib/games/A.md", "---\nclass: game\nstatus: played\n---\n", /"status" is personal/],
    ["lib/games/A.md", "---\nclass: game\n---\n# Review\nGood.\n", /"# Review" is personal/],
    ["lib/games/A.md", "---\nclass: game\nigbd-id: 5\n---\n", /unknown field "igbd-id"/],
    ["lib/games/A.md", "---\nclass: game\nigdb-id: abc\n---\n", /igdb-id must be a number/],
    ["lib/games/A.md", "---\nclass: game\nigdb-id: 250621\n---\n", /250621 is already used by|already used by lib\/games/],
    ["lib/games/A.md", "---\nclass: game\nrelease: soon\n---\n", /isn't a date/],
    ["lib/games/A.md", "---\nclass: mechanic\n---\n", /class: /],
    ["lib/games/A.md", "---js\n{}\n---\n", /only YAML/],
    ["lib/games/A.md", "---\ntitle: [\n---\n", /header can't be read/],
    ["lib/games/A.md", "Just text", /no header/],
    ["lib/games/A.md", "---\nclass: game\n---\n# Synopsis\n<script>alert(1)</script>\n", /HTML isn't allowed/],
    ["lib/games/A.md", "---\nclass: game\n---\n# Synopsis\n- a <img src=x onerror=y> b\n", /HTML isn't allowed/],
    ["lib/games/A.md", "---\nclass: game\n---\n```dataviewjs\nx\n```\n", /Dataview/],
    ["lib/games/A.md", "---\nclass: game\nformer-names: [Neva]\n---\n", /"Neva" is already used/],
    ["lib/games/A.md", `---\nclass: game\n---\n${"x".repeat(100_001)}`, /too large/],
    ["lib/games/A:B.md", "---\nclass: game\n---\n", /rename the file to "A-B.md"/],
    ["lib/mechanics/Air Jump.md", "---\nclass: mechanic\n---\n", /rename the file to "Air-Jump.md"/],
    ["lib/mechanics/A.md", "---\nclass: mechanic\ncategory: jumping\n---\n", /category "jumping" doesn't exist; use one of system/],
    ["lib/entities/Hades/Meg.md", '---\nclass: boss\ngame: "[[Hades]]"\n---\n', /no game page called "Hades"/],
    ["lib/entities/Neva/Meg.md", '---\nclass: boss\ngame: "[[Hades]]"\n---\n', /but its game is "Hades"/],
    ["lib/games/cover.png", "x", /not a place for pages/],
    ["lib/games/deep/A.md", "x", /not a place for pages/],
    [".obsidian/plugins/x/main.js", "x", /not a place for pages/],
    ["package.json", "{}", /not a place for pages/],
  ];
  for (const [file, content, expected] of cases) {
    const found = checkFiles({ [file]: content });
    assert.equal(found.length, 1, `${file} ${expected}: ${found.join(" | ") || "nothing found"}`);
    assert.match(found[0], expected);
  }
});

test("names that differ only in capitals clash", () => {
  const files = Object.keys(good);
  const root = pages(good);
  // A Mac can't hold both files, so list the page twice under another spelling.
  if (fs.existsSync(path.join(root, "lib/games/NEVA.md"))) {
    const { errors } = checkContent(root, [...files, "lib/games/NEVA.md"]);
    assert.match(errors[0].message, /same name as|already used/);
  } else {
    assert.match(checkFiles({ "lib/games/NEVA.md": "---\nclass: game\n---\n" })[0], /same name as/);
  }
});

test("a link to a file outside the pages is refused, not followed", () => {
  const root = pages(good);
  const secret = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "secret-")), "env");
  fs.writeFileSync(secret, "---\nTOKEN: hunter2\n---\n");
  fs.symlinkSync(secret, path.join(root, "lib/games/Evil.md"));
  const found = messages(root);
  assert.equal(found.length, 1);
  assert.match(found[0], /links to other files/);
  assert.doesNotMatch(found.join(), /hunter2/);
});

test("a page may only disappear if its old name is claimed", () => {
  const base = pages(good);
  const against = (files: Record<string, string>, options = {}) => messages(pages(files), { base: { root: base, files: listFiles(base) }, ...options });
  const { "lib/mechanics/Dash.md": dash, ...withoutDash } = good;

  assert.deepEqual(against(good), []);
  assert.match(against(withoutDash).join(), /Dash.md: the page "Dash" would disappear.*former-names: \[Dash\]/);
  assert.deepEqual(against(withoutDash, { allowRemovals: true }), []);
  const renamed = { ...withoutDash, "lib/mechanics/Dodge.md": dash.replace("class: mechanic", "class: mechanic\nformer-names: [Dash]") };
  assert.deepEqual(against(renamed), []);

  // Renaming a game moves its enemies' folder; that alone is enough for them.
  const { "lib/games/Neva.md": neva, "lib/entities/Neva/Mask.md": mask, ...rest } = good;
  const moved = {
    ...rest,
    "lib/games/Neva-II.md": neva.replace("class: game", "class: game\nformer-names: [Neva]"),
    "lib/entities/Neva-II/Mask.md": mask.replace("[[Neva]]", "[[Neva-II]]"),
  };
  assert.deepEqual(against(moved), []);
});

test("the server takes only plain files from GitHub, and leaves a clone alone", async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "tarball-"));
  const games = path.join(work, "o-r-abc/lib/games");
  fs.mkdirSync(games, { recursive: true });
  fs.writeFileSync(path.join(games, "Neva.md"), "page");
  fs.symlinkSync("Neva.md", path.join(games, "Link.md"));
  await tar.c({ gzip: true, file: path.join(work, "t.tgz"), cwd: work }, ["o-r-abc"]);
  globalThis.fetch = (async (url: string) =>
    String(url).includes("/tarball/")
      ? new Response(fs.readFileSync(path.join(work, "t.tgz")))
      : new Response(JSON.stringify({ object: { sha: "abc" } }))) as typeof fetch;

  const cfg = { token: async () => "t", repo: "o/r", branch: "main" };
  const dir = path.join(work, "content");
  assert.equal(await downloadContent(cfg, dir), "abc");
  assert.deepEqual(fs.readdirSync(path.join(dir, "lib/games")), ["Neva.md"]);

  const clone = pages(good);
  await assert.rejects(downloadContent(cfg, clone), /is a Git clone/);
  assert.ok(fs.existsSync(path.join(clone, "lib/mechanics/Dash.md")));
});
