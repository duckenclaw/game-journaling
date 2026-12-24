import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { parseFrontmatter } from "../content/frontmatter.js";
import { assertHasPages, contentRoot, StagedIO } from "../content/io.js";
import { resolveIgdbGames, writeIgdbGameFiles } from "../generate/game-files.js";
import { setSteamFields } from "../generate/markdown-writer.js";
import { fetchGamesByIds, fetchSteamApps, fetchSteamLinks } from "../igdb/client.js";
import { gameFrontmatterSchema } from "../sync/validators.js";
import { fetchOwned, fetchStoreItems, fetchWishlist, steamId } from "./client.js";
import { igdbGameFor, pageOfEdition, planPages, type ExistingPage } from "./match.js";

// npm run steam:pages [-- --dry-run]
//
// Creates pages for the games in a Steam library and wishlist, and gives every game page its
// Steam ids and tags. Only writes files in CONTENT_DIR: commit and push them there. The games go on
// the list afterwards, from /admin/steam, because the list exists only on the site.

const dryRun = process.argv.includes("--dry-run");

assertHasPages();
const io = new StagedIO();
const dir = path.join(contentRoot(), "lib/games");

interface Page extends ExistingPage {
  steamIds: number[];
}
const pages: Page[] = [];
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".md"))) {
  const fm = gameFrontmatterSchema.parse(parseFrontmatter(io.read(`lib/games/${file}`)!).data);
  const slug = file.slice(0, -3);
  pages.push({ slug, title: fm.title ?? slug.replace(/-/g, " "), igdbId: fm["igdb-id"] ?? null, steamIds: fm["steam-id"] });
}

const id = steamId();
const [owned, wishlist] = await Promise.all([fetchOwned(id), fetchWishlist(id)]);
const apps = [...new Set([...owned.map((g) => g.appId), ...wishlist])];
console.log(`Steam: ${owned.length} games in the library, ${wishlist.length} on the wishlist.`);

// ── Apps → games ──

const links = new Map((await fetchSteamLinks(apps)).map((l) => [l.appId, l]));
const known = new Set(pages.flatMap((p) => p.steamIds)); // set by hand or by an earlier run
const appsOf = new Map<number, number[]>();
const notOnIgdb: number[] = [];
const dlc: string[] = [];
const editions: string[] = [];
for (const app of apps) {
  if (known.has(app)) continue;
  const link = links.get(app);
  if (!link) {
    notOnIgdb.push(app);
    continue;
  }
  const original = pageOfEdition(link, pages);
  if (original) {
    original.steamIds.push(app);
    editions.push(`${link.game.name} → ${original.slug}`);
    continue;
  }
  const game = igdbGameFor(link, pages);
  if (game == null) dlc.push(link.game.name);
  else appsOf.set(game, [...(appsOf.get(game) ?? []), app]);
}

const plan = planPages(await fetchGamesByIds([...appsOf.keys()]), pages);
const created = plan.filter((p) => p.isNew);
const steamIds = new Map(pages.map((p) => [p.slug, p.steamIds]));
for (const { game, slug } of plan) steamIds.set(slug, [...(steamIds.get(slug) ?? []), ...appsOf.get(game.id)!]);

const resolved = await resolveIgdbGames(created.map((p) => p.game));
created.forEach((p, i) => writeIgdbGameFiles(p.slug, resolved[i], io));

// ── Steam ids and tags for every page, also games that aren't in this library ──

const unlinked = pages.filter((p) => p.igdbId && !steamIds.get(p.slug)!.length);
const found = await fetchSteamApps(unlinked.map((p) => p.igdbId!));
for (const page of unlinked) steamIds.set(page.slug, found.get(page.igdbId!) ?? []);

const store = await fetchStoreItems([...apps, ...[...steamIds.values()].flat()]);
let tagged = 0;
for (const [slug, ids] of steamIds) {
  if (!ids.length) continue;
  // The app with the most tags is the one on sale; the others are old or regional versions.
  const count = (app: number) => store.get(app)?.tags.length ?? 0;
  const ordered = [...new Set(ids)].sort((a, b) => count(b) - count(a) || a - b);
  const tags = store.get(ordered[0])?.tags ?? [];
  if (tags.length) tagged++;
  const file = `lib/games/${slug}.md`;
  io.write(file, setSteamFields(io.read(file)!, ordered, tags));
}

// ── Report ──

const names = new Map(owned.map((g) => [g.appId, g.name]));
const line = (label: string, items: string[]) => items.length && console.log(`\n${label} (${items.length}):\n  ${items.sort().join("\n  ")}`);
line("Skipped, not on IGDB", notOnIgdb.map((a) => store.get(a)?.name || names.get(a) || `App ${a}`));
line("Skipped, DLC", dlc);
line("Editions of a game that has a page", editions);
line("New pages named after the year, because the name is taken", created.filter((p) => /-\d{4,}$/.test(p.slug) && !/\d{4}$/.test(p.game.name)).map((p) => p.slug));
console.log(`\nPages: ${created.length} new, ${plan.length - created.length} linked to existing ones. ${tagged} of ${steamIds.size} have Steam tags.`);

if (dryRun) {
  line("New pages", created.map((p) => `${p.slug} (${p.game.name}, IGDB ${p.game.id})`));
  console.log(`\nDry run: ${io.changes.size} files would change.`);
} else {
  for (const f of io.files()) {
    const file = path.join(io.root, f.path);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, f.content);
  }
  console.log(`Wrote ${io.changes.size} files in ${io.root}. Check them, then commit and push there.`);
}
