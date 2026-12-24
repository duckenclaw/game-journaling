import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { matchSuggestions } from "../app/components/LinkTextarea.js";
import { checkStaged } from "../src/content/check.js";
import { parseFrontmatter } from "../src/content/frontmatter.js";
import { editorFields, InvalidEditError, pageAddress, readPage, writePage } from "../src/content/page-file.js";

const game = `---
class: game
title: "Neva: A Story"
igdb-id: 250621
steam-tags:
  - Indie
game-genre:
  - Platform
  - "Hack and slash/Beat 'em up"
developer:
  - "[[Nomada-Studio]]"
  - "[[1C:Odd]]"
release: 2024-10-15
release-precision: day
release-human: "Oct 15, 2024"
approximate-time: 5
---

# Synopsis
A story.

# Mechanics
- [[Dash]]
`;
const edit = (raw: string, values: Record<string, string>, body?: string) => {
  const page = readPage(raw, "games");
  return writePage(raw, "games", { values: { ...page.values, ...values }, body: body ?? page.body });
};

test("addresses only lead to page files", () => {
  assert.equal(pageAddress("games/Neva")?.file, "lib/games/Neva.md");
  assert.deepEqual(pageAddress("games/Neva/Dark-Mask"), {
    kind: "entities",
    slug: "Neva/Dark-Mask",
    file: "lib/entities/Neva/Dark-Mask.md",
    href: "/games/Neva/Dark-Mask",
    game: "Neva",
  });
  assert.equal(pageAddress("mechanics/Dash")?.file, "lib/mechanics/Dash.md");
  for (const bad of ["", "games", "games/", "games/..", "games/../x", "games/a/b/c", "mechanics/a/b", "studios/X", "games/..\\x", "games/.git", "games/a\0"]) {
    assert.equal(pageAddress(bad), null, JSON.stringify(bad));
  }
});

test("saving without changes leaves the file exactly as it was", () => {
  for (const raw of [game, game.replaceAll("\n", "\r\n"), game.trimEnd(), `${game}\n\n`, "---\nclass: game\n---", "---\nclass: game\n---\n"]) {
    assert.equal(edit(raw, {}), raw);
    // Browsers send textareas with CRLF.
    assert.equal(edit(raw, {}, readPage(raw, "games").body.replaceAll("\n", "\r\n")), raw);
  }
});

test("a changed field rewrites its own lines and no others", () => {
  assert.equal(edit(game, { title: "Neva" }), game.replace('title: "Neva: A Story"', "title: Neva"));
  assert.equal(edit(game, { "game-genre": "Platform\n yes \n" }), game.replace(`  - "Hack and slash/Beat 'em up"`, '  - "yes"'));
  assert.equal(edit(game, { developer: "1C:Odd\nDevolver Digital" }), game.replace('  - "[[Nomada-Studio]]"\n  - "[[1C:Odd]]"', '  - "[[1C:Odd]]"\n  - "[[Devolver-Digital]]"'));
  assert.equal(edit(game, { "approximate-time": "" }), game.replace("approximate-time: 5", "approximate-time:"));
  // A field the file didn't have yet, in a file with Windows line endings.
  const crlf = game.replaceAll("\n", "\r\n");
  assert.equal(edit(crlf, { engine: "Unity" }), crlf.replace("approximate-time: 5\r\n", "approximate-time: 5\r\nengine: Unity\r\n"));
});

test("a new release date also changes how it's shown", () => {
  const { data } = parseFrontmatter(edit(game, { release: "2025-02" }));
  assert.deepEqual([data.release, data["release-precision"], data["release-human"]], ["2025-02", "month", "Feb 2025"]);
  assert.match(edit(game, { release: "2025-03-01" }), /release: 2025-03-01\nrelease-precision: day\nrelease-human: "Mar 1, 2025"/);
  assert.match(edit(game, { release: "" }), /release: YYYY-MM-DD\nrelease-precision:\nrelease-human:\n/);
  for (const bad of ["soon", "2025-02-31", "2025-13"]) assert.throws(() => edit(game, { release: bad }), InvalidEditError, bad);
  assert.throws(() => edit(game, { "approximate-time": "long" }), InvalidEditError);
});

test("values can't add header lines or fields of their own", () => {
  for (const nasty of ["x\nstatus: played", "x\n---\nboo", '"', "[[a", "- a", "# a", "{a: b}"]) {
    const out = edit(game, { title: nasty, engine: nasty, "game-genre": nasty, developer: nasty, director: nasty });
    const { data, content } = parseFrontmatter(out);
    assert.equal(data.title, nasty.replace("\n", " ").replace("\n", " "));
    assert.equal(data.status, undefined);
    assert.equal(content, parseFrontmatter(game).content);
  }
  assert.throws(() => writePage("---\nclass: boss\n---\n", "entities", { values: { class: "game" }, body: "" }), InvalidEditError);
  assert.throws(() => writePage("---\nclass: boss\n---\n", "entities", { values: { class: "" }, body: "" }), InvalidEditError);
});

test("new text goes in with the file's own line endings", () => {
  assert.equal(edit(game, {}, "New\r\ntext\n\n"), `${game.slice(0, game.indexOf("# Synopsis"))}New\ntext\n`);
  assert.ok(edit(game.replaceAll("\n", "\r\n"), {}, "New\ntext").endsWith("\r\n\r\nNew\r\ntext\r\n"));
});

test("the check looks at the unsaved page among the saved ones", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pages-"));
  fs.mkdirSync(path.join(root, "lib/games"), { recursive: true });
  fs.writeFileSync(path.join(root, "lib/games/Neva.md"), game);
  fs.writeFileSync(path.join(root, "lib/games/Broken.md"), "someone else's mistake");
  const check = (file: string, text: string) => checkStaged(root, new Map([[file, text]]));
  assert.deepEqual(check("lib/games/Neva.md", edit(game, { title: "Neva" })), []);
  assert.match(check("lib/games/Neva.md", edit(game, {}, "<script>x</script>")).join(), /HTML isn't allowed/);
  assert.match(check("lib/games/Zeva.md", game).join(), /already used by lib\/games\/Neva\.md/);
});

test("every editable field exists on its kind of page", () => {
  for (const kind of ["games", "mechanics", "entities"] as const) assert.ok(editorFields(kind).some((f) => f.key === "title"));
});

test("suggestions put the closest titles first", () => {
  const all = ["Air Dash", "Dashboard", "Balderdash", "Dash", "Parry"].map((title) => ({ title, name: title.replace(" ", "-"), kind: "mechanic" as const }));
  assert.deepEqual(matchSuggestions(all, "dash").map((s) => s.title), ["Dashboard", "Dash", "Air Dash"]);
  assert.deepEqual(matchSuggestions(all, "erd").map((s) => s.title), ["Balderdash"]);
  assert.deepEqual(matchSuggestions(all, "air-d").map((s) => s.title), ["Air Dash"]);
});
