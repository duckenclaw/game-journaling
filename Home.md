# 🎮 Game Journal

```dataviewjs
// Control panel. Needs Dataview → "Enable JavaScript queries" and the desktop app
// (buttons run npm in this vault and Obsidian Git commands).
const { exec } = require("child_process");
const vault = app.vault.adapter.basePath;
const WIKI = "https://wiki.duckenclaw.eu";

// Obsidian doesn't inherit your shell PATH, so load nvm before calling npm.
const withNode = (cmd) =>
  `export NVM_DIR="$HOME/.nvm"; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"; ` +
  `export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"; ${cmd}`;

const root = dv.el("div", "", { attr: { style: "display:flex;flex-direction:column;gap:12px" } });
const row = (parent) => parent.createEl("div", { attr: { style: "display:flex;gap:8px;flex-wrap:wrap;align-items:center" } });
const log = (() => {
  const pre = createEl("pre", { attr: { style: "max-height:260px;overflow:auto;white-space:pre-wrap;display:none" } });
  return {
    el: pre,
    show(text) { pre.style.display = "block"; pre.textContent = text; pre.scrollTop = pre.scrollHeight; },
    add(text) { this.show(pre.textContent + text); },
  };
})();

// ── Generate a single game ──────────────────────────
root.createEl("h3", { text: "Add a game" });
const gen = row(root);
const nameInput = gen.createEl("input", { type: "text", placeholder: "Game name, e.g. Astro Bot" });
nameInput.style.minWidth = "240px";
const idInput = gen.createEl("input", { type: "text", placeholder: "IGDB id (optional)" });
idInput.style.width = "140px";
const genBtn = gen.createEl("button", { text: "Generate", cls: "mod-cta" });
root.createEl("small", {
  text: "Picks the best IGDB match. If it picks the wrong game, enter the IGDB id and run again.",
  attr: { style: "opacity:.7" },
});

// npm writes the note from outside Obsidian, which takes a moment to notice it. Opening it by
// link before that makes Obsidian try to create it ("File already exists"), so wait for the file.
const openGenerated = async (path) => {
  const deadline = Date.now() + 10000;
  let file = app.vault.getFileByPath(path);
  while (!file && Date.now() < deadline) {
    await sleep(50);
    file = app.vault.getFileByPath(path);
  }
  if (!file) return new Notice(`${path} was written, but Obsidian hasn't picked it up yet`);
  await app.workspace.getLeaf("tab").openFile(file);
};

const run = () => {
  const name = nameInput.value.trim();
  const igdbId = idInput.value.trim();
  if (!name) return new Notice("Enter a game name first");
  if (igdbId && !/^\d+$/.test(igdbId)) return new Notice("IGDB id must be a number");
  genBtn.disabled = true;
  log.show(`$ npm run generate:single "${name}"${igdbId ? ` --igdb-id ${igdbId}` : ""}\n`);
  // Name and id go in as env vars, so quotes in a title can't break the command.
  const cmd = withNode(`npm run --silent generate:single -- "$GAME_NAME"${igdbId ? ` --igdb-id "$IGDB_ID"` : ""}`);
  const child = exec(cmd, {
    cwd: vault,
    shell: "/bin/zsh",
    env: { ...process.env, GAME_NAME: name, IGDB_ID: igdbId, FORCE_COLOR: "0" },
  });
  child.stdout.on("data", (d) => log.add(d));
  child.stderr.on("data", (d) => log.add(d));
  child.on("close", (code) => {
    genBtn.disabled = false;
    const written = [...log.el.textContent.matchAll(/Wrote: (lib\/games\/[^\s]+\.md)/g)].map((m) => m[1]);
    if (code === 0 && written.length) {
      new Notice(`Generated ${written[0]}`);
      openGenerated(written[0]);
    } else if (code === 0) {
      new Notice("Done (no game file written, see log)");
    } else {
      new Notice(`Generate failed (exit ${code}), see log`);
    }
  });
};
genBtn.onclick = run;
nameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") run(); });

// ── Publish ─────────────────────────────────────────
root.createEl("h3", { text: "Publish" });
const pub = row(root);

const command = (id, label) => {
  if (!app.commands.commands[id]) return new Notice(`Command not found: ${id}. Is Obsidian Git enabled?`);
  app.commands.executeCommandById(id);
  new Notice(label);
};

pub.createEl("button", { text: "⬆️ Push to GitHub", cls: "mod-cta" }).onclick = () =>
  command("obsidian-git:push", "Committing and pushing… the wiki updates once GitHub delivers the webhook.");
pub.createEl("button", { text: "⬇️ Pull" }).onclick = () => command("obsidian-git:pull", "Pulling from GitHub…");
pub.createEl("button", { text: "🔄 Sync wiki database" }).onclick = () => window.open(`${WIKI}/admin`);
pub.createEl("button", { text: "🌐 Open wiki" }).onclick = () => window.open(WIKI);
root.createEl("small", {
  text: "Pushing changes under lib/ syncs the wiki by itself. Use Sync only if a push didn't show up: it opens the admin dashboard, where 'Sync now' pulls from GitHub into the database.",
  attr: { style: "opacity:.7" },
});

root.appendChild(log.el);
```

## All games

```dataviewjs
const games = dv.pages('"lib/games"').where((p) => p.class === "game");
const statuses = ["all", "playing", "played", "finished", "bought", "not started"];

const bar = dv.el("div", "", { attr: { style: "display:flex;gap:8px;align-items:center;margin-bottom:8px" } });
const search = bar.createEl("input", { type: "text", placeholder: "Search title…" });
const select = bar.createEl("select");
for (const s of statuses) select.createEl("option", { text: s, value: s });
const count = bar.createEl("span", { attr: { style: "opacity:.7" } });
const host = dv.el("div", "");

const cover = (id) => (id ? `<img src="https://images.igdb.com/igdb/image/upload/t_cover_small/${id}.jpg" width="45">` : "");
const list = (v) => (v ? [].concat(v).join(", ") : "");

const render = () => {
  const q = search.value.trim().toLowerCase();
  const s = select.value;
  const rows = games
    .where((p) => s === "all" || p.status === s)
    .where((p) => !q || String(p.title ?? p.file.name).toLowerCase().includes(q))
    .sort((p) => String(p.title ?? p.file.name).toLowerCase());
  count.textContent = `${rows.length} games`;
  host.empty();
  dv.api.table(
    ["", "Game", "Status", "Genre", "Released", "Hours"],
    rows.map((p) => [
      cover(p.cover),
      dv.fileLink(p.file.path, false, p.title ?? p.file.name),
      p.status,
      list(p["game-genre"]),
      p.release ? p.release.year ?? p.release : "",
      p["approximate-time"] ?? "",
    ]),
    host,
    dv.component,
    dv.currentFilePath,
  );
};
search.addEventListener("input", render);
select.addEventListener("change", render);
render();
```
