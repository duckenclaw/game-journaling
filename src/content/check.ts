import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { marked, type Token } from "marked";
import {
  designerFrontmatterSchema,
  entityFrontmatterSchema,
  gameFrontmatterSchema,
  mechanicFrontmatterSchema,
  publisherFrontmatterSchema,
  studioFrontmatterSchema,
} from "../sync/validators.js";
import { parseWikiLink, slugFromPath, toSlug } from "../sync/wiki-link.js";
import { MECHANIC_CATEGORIES } from "./categories.js";
import { parseFrontmatter } from "./frontmatter.js";
import { contentRoot } from "./io.js";

// Checks a copy of the content repo before a change to it is merged. Sync forgives a lot, so one
// bad file can't break the site; this is stricter, so mistakes are caught while they are cheap.
//
//   npm run check                                       the pages in CONTENT_DIR
//   npm run check -- ../pages --base ../base            also: does every old address still work?
//   npm run check -- ../pages --base ../base --allow-removals
//
// The pages come from strangers: they are only read here, never run or followed.

export interface Problem {
  file: string;
  message: string;
}

export interface CheckResult {
  errors: Problem[];
  /** Worth knowing, but no reason to refuse the change. */
  notes: Problem[];
}

const MAX_BYTES = 100_000;
const ROOT_FILES = /^(README\.md|CONTRIBUTING\.md|LICENSE\.md|\.gitignore|\.gitattributes|\.github\/.+)$/;
const OTHER_LIB_FILES = /^lib\/(LICENSE\.md|templates\/[a-z]+-template\.md)$/;
const PAGE = /^lib\/(?:(games|mechanics|studios|publishers|designers)|entities\/([^/]+))\/([^/]+)\.md$/;

const SCHEMAS = {
  games: gameFrontmatterSchema,
  mechanics: mechanicFrontmatterSchema,
  studios: studioFrontmatterSchema,
  publishers: publisherFrontmatterSchema,
  designers: designerFrontmatterSchema,
  entities: entityFrontmatterSchema,
};
type Kind = keyof typeof SCHEMAS;

/** Fields the site doesn't use yet, but files have. */
const EXTRA_FIELDS: Partial<Record<Kind, string[]>> = { games: ["game-themes"] };
const PERSONAL = new Set(["status", "platform", "review", "notes", "rating", "score"]);

const isEmpty = (v: unknown) => v == null || v === "";

interface Page {
  file: string;
  kind: Kind;
  /** As in the address: "Neva", or "Neva/Darkness-Mask" for an entity. */
  slug: string;
  formerNames: string[];
  data: Record<string, unknown>;
  content: string;
}

/** Every file in a Git checkout, new ones included, ignored ones not. */
export function listFiles(root: string): string[] {
  const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root,
    encoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return [...new Set(out.split("\0"))].filter((f) => f && fs.lstatSync(path.join(root, f), { throwIfNoEntry: false })).sort();
}

/** The pages under lib/, for a server that has no Git clone. */
export function listLib(root: string): string[] {
  return (fs.readdirSync(path.join(root, "lib"), { recursive: true, withFileTypes: true }) as fs.Dirent[])
    .filter((e) => !e.isDirectory())
    .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
    .sort();
}

/** `staged` holds files that aren't saved yet, by path; they count instead of the ones on disk. */
function readPages(root: string, files: string[], fail: (file: string, message: string) => void, staged?: ReadonlyMap<string, string>): Page[] {
  const pages: Page[] = [];
  for (const file of files) {
    const draft = staged?.get(file);
    const stat = draft === undefined ? fs.lstatSync(path.join(root, file)) : null;
    if (stat && !stat.isFile()) {
      fail(file, "links to other files and submodules aren't allowed; add the page itself");
      continue;
    }
    if (ROOT_FILES.test(file) || OTHER_LIB_FILES.test(file)) continue;
    const match = file.match(PAGE);
    if (!match) {
      fail(file, "not a place for pages; see CONTRIBUTING.md for where each kind goes");
      continue;
    }
    const size = stat?.size ?? Buffer.byteLength(draft!);
    if (size > MAX_BYTES) {
      fail(file, `too large (${Math.round(size / 1000)} KB; the limit is ${MAX_BYTES / 1000} KB)`);
      continue;
    }
    const [, folder, game, name] = match;
    const kind = (folder ?? "entities") as Kind;
    try {
      const { data, content } = parseFrontmatter(draft ?? fs.readFileSync(path.join(root, file), "utf-8"));
      const former = isEmpty(data["former-names"]) ? [] : [data["former-names"]].flat();
      const names = former.map((n) => parseWikiLink(String(n).trim())).filter(Boolean);
      pages.push({
        file,
        kind,
        slug: game ? `${game}/${name}` : name,
        formerNames: kind === "games" ? names : names.map((n) => (game ? `${game}/${toSlug(n)}` : toSlug(n))),
        data,
        content,
      });
    } catch (err) {
      fail(file, `the header can't be read: ${(err instanceof Error ? err.message : String(err)).split("\n")[0]}`);
    }
  }
  return pages;
}

function checkHeader(page: Page, fail: (message: string) => void): void {
  const { kind, data } = page;
  const schema = SCHEMAS[kind];
  if (!Object.keys(data).length) return fail('no header; start the file with "---", its fields and "---"');

  if (kind === "mechanics" && !isEmpty(data.category) && !(MECHANIC_CATEGORIES as readonly unknown[]).includes(data.category)) {
    fail(`category "${data.category}" doesn't exist; use one of ${MECHANIC_CATEGORIES.join(", ")}`);
  } else {
    const result = schema.safeParse(data);
    if (!result.success) for (const issue of result.error.issues) fail(`${issue.path.join(".") || "header"}: ${issue.message}`);
  }

  const known = new Set([...Object.keys(schema.shape), ...(EXTRA_FIELDS[kind] ?? [])]);
  for (const key of Object.keys(data)) {
    if (PERSONAL.has(key)) fail(`"${key}" is personal, so it belongs in a game list on the site, not in a shared page`);
    else if (!known.has(key)) fail(`unknown field "${key}"`);
  }

  if (kind !== "games") return;
  // Sync ignores these when they are wrong, which would hide the mistake.
  for (const key of ["igdb-id", "bgg-id"]) {
    const id = Number(data[key]);
    if (!isEmpty(data[key]) && !(Number.isInteger(id) && id > 0)) fail(`${key} must be a number`);
  }
  const apps = isEmpty(data["steam-id"]) ? [] : [data["steam-id"]].flat();
  if (apps.some((a) => !(Number.isInteger(Number(a)) && Number(a) > 0))) fail("steam-id must be a number, or a list of numbers");
  const precision = ["day", "month", "quarter", "year", "tba"];
  if (!isEmpty(data["release-precision"]) && !precision.includes(String(data["release-precision"]))) {
    fail(`release-precision must be one of ${precision.join(", ")}`);
  }
  const hours = data["approximate-time"];
  if (!isEmpty(hours) && !(parseFloat(String(hours)) > 0)) fail("approximate-time must be a number of hours");
  const release = data.release;
  if (!isEmpty(release) && !(release instanceof Date) && !/^(\d{4}(-\d{2}){0,2}|YYYY-MM-DD)$/.test(String(release))) {
    fail(`release "${release}" isn't a date; write it as 2026-12-24`);
  }
}

function* walk(tokens: Token[]): Generator<Token> {
  for (const token of tokens) {
    yield token;
    if ("tokens" in token && token.tokens) yield* walk(token.tokens);
    if (token.type === "list") yield* walk(token.items);
    if (token.type === "table") for (const cell of [...token.header, ...token.rows.flat()]) yield* walk(cell.tokens);
  }
}

function checkBody(page: Page, fail: (message: string) => void): void {
  for (const token of walk(marked.lexer(page.content))) {
    if (token.type === "html" && token.raw.replace(/<!--[\s\S]*?-->/g, "").trim()) {
      fail(`HTML isn't allowed, use markdown instead: ${token.raw.trim().split("\n")[0].slice(0, 60)}`);
    }
    if (token.type === "code" && /^\s*dataview/i.test(token.lang ?? "")) fail("Dataview blocks aren't allowed");
    if (token.type === "codespan" && /^\$=/.test(token.text)) fail("Dataview code isn't allowed");
    if (page.kind === "games" && token.type === "heading" && token.depth === 1 && /^(review|notes)$/i.test(token.text.trim())) {
      fail(`"# ${token.text.trim()}" is personal, so it belongs in a game list on the site, not in a shared page`);
    }
  }
  if (page.content.includes("<%")) fail("Templater code (<% %>) isn't allowed");
}

/** Check the given files (paths relative to root). With `base`, also that no address stops working. */
export function checkContent(
  root: string,
  files: string[],
  { base, allowRemovals = false, staged }: { base?: { root: string; files: string[] }; allowRemovals?: boolean; staged?: ReadonlyMap<string, string> } = {},
): CheckResult {
  const errors: Problem[] = [];
  const notes: Problem[] = [];
  const fail = (file: string, message: string) => errors.push({ file, message });

  const pages = readPages(root, files, fail, staged);
  for (const page of pages) {
    const report = (message: string) => fail(page.file, message);
    checkHeader(page, report);
    checkBody(page, report);
    const name = slugFromPath(page.file);
    // Mechanics and entities get their address from toSlug; other names only have to work on every computer.
    const strict = page.kind === "mechanics" || page.kind === "entities";
    if (strict ? toSlug(name) !== name : /[\s\\:*?"<>|#[\]\u0000-\u001f]|^[-.]/.test(name)) {
      report(`rename the file to "${toSlug(name)}.md" (hyphens instead of spaces and special characters)`);
    }
  }

  // ── Names: one page per name, whatever the capitals (Macs and Windows can't tell them apart) ──

  const claimed = new Map<string, Page>();
  const key = (kind: Kind, slug: string) => `${kind}/${slug.normalize("NFC").toLowerCase()}`;
  for (const page of pages) {
    const other = claimed.get(key(page.kind, page.slug));
    if (other) fail(page.file, `has the same name as ${other.file}`);
    else claimed.set(key(page.kind, page.slug), page);
  }
  for (const page of pages) {
    for (const name of page.formerNames) {
      const other = claimed.get(key(page.kind, name));
      if (other && other !== page) fail(page.file, `former name "${name}" is already used by ${other.file}`);
      else claimed.set(key(page.kind, name), page);
    }
  }
  const find = (kind: Kind, link: string) => claimed.get(key(kind, link)) ?? claimed.get(key(kind, toSlug(link)));

  for (const field of ["igdb-id", "bgg-id", "steam-id"]) {
    const seen = new Map<string, Page>();
    for (const page of pages.filter((p) => p.kind === "games" && !isEmpty(p.data[field]))) {
      for (const id of [page.data[field]].flat().map(String)) {
        const other = seen.get(id);
        if (other) fail(page.file, `${field} ${id} is already used by ${other.file}`);
        else seen.set(id, page);
      }
    }
  }

  // ── Links ──

  const links = (value: unknown) => (isEmpty(value) ? [] : [value].flat().map((v) => parseWikiLink(String(v))));
  for (const page of pages) {
    if (page.kind === "entities") {
      const folder = page.slug.split("/")[0];
      const [game] = links(page.data.game);
      if (!find("games", folder)) fail(page.file, `there is no game page called "${folder}"`);
      else if (game && find("games", game) !== find("games", folder)) fail(page.file, `is in the folder of ${folder}, but its game is "${game}"`);
      for (const v of links(page.data["variant-of"])) {
        if (!find("entities", `${folder}/${toSlug(v)}`)) notes.push({ file: page.file, message: `variant-of: ${v} has no page yet` });
      }
    }
    const mechanics = page.kind === "entities" ? links(page.data.mechanics) : page.kind === "mechanics" ? links(page.data.related) : [];
    for (const m of mechanics) {
      if (!find("mechanics", m)) notes.push({ file: page.file, message: `${m} has no page yet` });
    }
  }

  // ── Every address that worked before still has to lead somewhere ──

  if (base && !allowRemovals) {
    // Broken files in the old copy are nobody's fault now. Studios and the like have no address.
    for (const old of readPages(base.root, base.files, () => {})) {
      if (!["games", "mechanics", "entities"].includes(old.kind)) continue;
      if (errors.some((e) => e.file === old.file)) continue; // already reported, e.g. an unreadable header
      const gone = [old.slug, ...old.formerNames].filter((name) => !find(old.kind, name));
      // A renamed game takes its enemies along.
      const left = gone.filter((name) => {
        if (old.kind !== "entities") return true;
        const [game, entity] = name.split("/");
        const now = find("games", game);
        return !now || !find("entities", `${now.slug}/${entity}`);
      });
      if (!left.length) continue;
      const names = left.map((n) => n.split("/").pop());
      fail(old.file, `the page "${names.join('", "')}" would disappear. If it was renamed, add this to the new file: former-names: [${names.join(", ")}]`);
    }
  }

  return { errors, notes };
}

/**
 * What's wrong with files somebody is about to save on the site. Mistakes that are already in
 * other pages aren't theirs to fix, so they don't count.
 */
export function checkStaged(root: string, staged: ReadonlyMap<string, string>): string[] {
  const files = [...new Set([...listLib(root), ...staged.keys()])];
  return checkContent(root, files, { staged })
    .errors.filter((e) => staged.has(e.file))
    .map((e) => e.message);
}

// ── CLI ──

/** One line, so text from a page can't pass for a command to GitHub Actions. */
const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, " ");
const escapeData = (s: string) => oneLine(s).replace(/%/g, "%25");
const escapeProperty = (s: string) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

function print({ file, message }: Problem, level: "error" | "notice"): void {
  if (process.env.GITHUB_ACTIONS) console.log(`::${level} file=${escapeProperty(file)}::${escapeData(`${file}: ${message}`)}`);
  else console.log(`${level === "error" ? "✗" : "·"} ${oneLine(file)}: ${oneLine(message)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const baseAt = args.indexOf("--base");
  const baseRoot = baseAt >= 0 ? args.splice(baseAt, 2)[1] : undefined;
  if (baseAt >= 0 && !baseRoot) throw new Error("--base needs a folder");
  const allowRemovals = args.includes("--allow-removals");
  const root = path.resolve(args.find((a) => !a.startsWith("--")) ?? contentRoot());

  const files = listFiles(root);
  if (!files.some((f) => f.startsWith("lib/games/"))) {
    console.error(`No pages in ${root}. Give the folder of the pages repo, or set CONTENT_DIR.`);
    process.exit(1);
  }
  const { errors, notes } = checkContent(root, files, {
    base: baseRoot ? { root: path.resolve(baseRoot), files: listFiles(path.resolve(baseRoot)) } : undefined,
    allowRemovals,
  });
  // GitHub shows only a few annotations per run, so don't spend them on notes when there are errors.
  if (!errors.length || !process.env.GITHUB_ACTIONS) notes.forEach((n) => print(n, "notice"));
  errors.forEach((e) => print(e, "error"));
  console.log(errors.length ? `\n${errors.length} to fix.` : `\n${files.length} files checked, nothing to fix.`);
  process.exit(errors.length ? 1 : 0);
}
