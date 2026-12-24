import { isDeepStrictEqual } from "node:util";
import { yamlString } from "../generate/markdown-writer.js";
import { parseWikiLink, toSlug } from "../sync/wiki-link.js";
import { ENTITY_KINDS, MECHANIC_CATEGORIES } from "./categories.js";
import { parseFrontmatter, replaceHeaderFields } from "./frontmatter.js";

// What the site editor shows of a page file, and how its changes go back into the file. Only what
// was changed is rewritten: a save must not touch lines the person never saw.

export type PageKind = "games" | "mechanics" | "entities";

export interface PageAddress {
  kind: PageKind;
  /** As in the site's addresses: "Neva", or "Neva/Darkness-Mask" for an enemy. */
  slug: string;
  /** Path in the pages repo. */
  file: string;
  /** Where the page is on the site. */
  href: string;
  /** The game the page belongs to, for links to its enemies. */
  game?: string;
}

/** "games/Neva", "games/Neva/Darkness-Mask" or "mechanics/Dash"; null for anything else. */
export function pageAddress(address: string): PageAddress | null {
  const [root, ...names] = address.split("/");
  // The names become a file path, so nothing that could lead out of the folder.
  if (!names.length || names.some((n) => !n || n.startsWith(".") || /[\\\u0000-\u001f]/.test(n))) return null;
  const href = `/${root}/${names.map(encodeURIComponent).join("/")}`;
  const slug = names.join("/");
  if (root === "mechanics" && names.length === 1) return { kind: "mechanics", slug, file: `lib/mechanics/${slug}.md`, href };
  if (root === "games" && names.length === 1) return { kind: "games", slug, file: `lib/games/${slug}.md`, href, game: slug };
  if (root === "games" && names.length === 2) return { kind: "entities", slug, file: `lib/entities/${slug}.md`, href, game: names[0] };
  return null;
}

export interface EditorField {
  key: string;
  label: string;
  /** lines: one value per line. link and links: names of other pages, written as [[links]]. */
  type: "text" | "lines" | "link" | "links" | "select";
  options?: readonly string[];
  /** A select that can't be left empty. */
  required?: boolean;
  hint?: string;
}

const FIELDS: Record<PageKind, EditorField[]> = {
  games: [
    { key: "title", label: "Title", type: "text" },
    { key: "release", label: "Release date", type: "text", hint: "2026-12-24, 2026-12 or 2026" },
    { key: "approximate-time", label: "Hours to finish", type: "text" },
    { key: "engine", label: "Engine", type: "text" },
    { key: "director", label: "Director", type: "link" },
    { key: "developer", label: "Developers", type: "links", hint: "One per line" },
    { key: "publisher", label: "Publishers", type: "links", hint: "One per line" },
    { key: "game-genre", label: "Genres", type: "lines", hint: "One per line" },
    { key: "game-modes", label: "Modes", type: "lines", hint: "One per line" },
    { key: "player-perspective", label: "Perspective", type: "lines", hint: "One per line" },
  ],
  mechanics: [
    { key: "title", label: "Title", type: "text" },
    { key: "category", label: "Category", type: "select", options: MECHANIC_CATEGORIES },
    { key: "aliases", label: "Also called", type: "lines", hint: "One per line" },
    { key: "tags", label: "Tags", type: "lines", hint: "One per line" },
    { key: "related", label: "Related mechanics", type: "links", hint: "One per line" },
  ],
  entities: [
    { key: "title", label: "Title", type: "text" },
    { key: "class", label: "Kind", type: "select", options: ENTITY_KINDS, required: true },
    { key: "mechanics", label: "Mechanics", type: "links", hint: "One per line" },
    { key: "variant-of", label: "Variant of", type: "link", hint: "Another enemy in this game" },
  ],
};

export const editorFields = (kind: PageKind): EditorField[] => FIELDS[kind];

function show(field: EditorField, value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (field.key === "release" && value === "YYYY-MM-DD") return "";
  const values = [value].flat().map((v) => String(v ?? "").trim());
  return values.map((v) => (field.type.startsWith("link") ? parseWikiLink(v) : v)).filter(Boolean).join("\n");
}

const clean = (value: string) =>
  value
    .split(/\r?\n/)
    .map((v) => v.trim())
    .filter(Boolean)
    .join("\n");

/** Split where the header ends. The blank lines before the text aren't shown, but are kept. */
function split(raw: string): { head: string; gap: string; text: string } {
  const header = raw.match(/^---[^\r\n]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/)?.[0];
  if (!header) throw new Error("This page has no readable header, so it can only be edited on GitHub");
  const rest = raw.slice(header.length);
  const gap = rest.match(/^(?:[ \t]*\r?\n)*/)![0];
  return { head: header, gap, text: rest.slice(gap.length) };
}

export interface EditablePage {
  values: Record<string, string>;
  body: string;
}

export function readPage(raw: string, kind: PageKind): EditablePage {
  const { data } = parseFrontmatter(raw);
  return {
    values: Object.fromEntries(FIELDS[kind].map((f) => [f.key, show(f, data[f.key])])),
    body: split(raw).text.replace(/\r\n/g, "\n").trimEnd(),
  };
}

/** How IGDB imports write a date, so edited ones look the same on the page. */
function releaseFields(date: string): { precision: string; human: string } | null {
  const match = date.match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/);
  if (!match) return null;
  const [, y, m, d] = match;
  const at = new Date(Date.UTC(Number(y), Number(m ?? 1) - 1, Number(d ?? 1)));
  if (at.getUTCMonth() !== Number(m ?? 1) - 1) return null; // 31 February
  const human = at.toLocaleDateString("en-US", {
    timeZone: "UTC",
    year: "numeric",
    ...(m && { month: "short" }),
    ...(d && { day: "numeric" }),
  });
  return { precision: d ? "day" : m ? "month" : "year", human };
}

/** A mistake the person can fix in the form. */
export class InvalidEditError extends Error {}

/** The file with the edited values and text put in, everything else as it was. */
export function writePage(raw: string, kind: PageKind, edit: { values: Record<string, string | undefined>; body: string }): string {
  const { data } = parseFrontmatter(raw);
  const lines = new Map<string, string[]>();

  for (const field of FIELDS[kind]) {
    const { key } = field;
    const before = show(field, data[key]);
    const given = edit.values[key];
    if (given === undefined || clean(given) === before) continue;
    const values = clean(given).split("\n").filter(Boolean);

    if (field.type === "select") {
      if (values.length ? !field.options!.includes(values[0]) : field.required) throw new InvalidEditError(`${field.label}: pick one of the options`);
      lines.set(key, [`${key}: ${values[0] ?? ""}`.trimEnd()]);
    } else if (key === "release") {
      const release = values.length ? releaseFields(values[0]) : { precision: "", human: "" };
      if (!release) throw new InvalidEditError("Release date: write it as 2026-12-24, 2026-12 or 2026");
      // A bare year or month would be read as a number or text either way; quotes keep it as written.
      const value = release.precision === "day" ? values[0] : values.length ? `"${values[0]}"` : "YYYY-MM-DD";
      lines.set(key, [`release: ${value}`]);
      // These say the same thing for people, and would still show the old date.
      lines.set("release-precision", [`release-precision: ${release.precision}`.trimEnd()]);
      lines.set("release-human", [`release-human: ${release.human && `"${release.human}"`}`.trimEnd()]);
    } else if (key === "approximate-time") {
      if (values.length && !(/^\d+(\.\d+)?$/.test(values[0]) && Number(values[0]) > 0)) throw new InvalidEditError("Hours to finish: write a number");
      lines.set(key, [`${key}: ${values[0] ?? ""}`.trimEnd()]);
    } else if (field.type === "text") {
      lines.set(key, [`${key}: ${yamlString(values.join(" "))}`.trimEnd()]);
    } else {
      const old = before.split("\n");
      const link = (v: string) => JSON.stringify(`[[${old.includes(v) ? v : toSlug(parseWikiLink(v))}]]`);
      if (field.type === "link") lines.set(key, [`${key}: ${values.length ? link(values.join(" ")) : ""}`.trimEnd()]);
      else lines.set(key, [`${key}:`, ...values.map((v) => `  - ${field.type === "links" ? link(v) : yamlString(v)}`)]);
    }
  }

  const { head, gap, text } = split(raw);
  const eol = head.includes("\r\n") ? "\r\n" : "\n";
  const newHead = lines.size ? replaceHeaderFields(head, lines) : head;

  // The header is edited as text, to keep its layout. Make sure nothing else in it changed.
  const now = parseFrontmatter(newHead).data;
  for (const key of new Set([...Object.keys(data), ...Object.keys(now)])) {
    if (!lines.has(key) && !isDeepStrictEqual(data[key], now[key])) throw new Error(`Couldn't change the header without touching "${key}"; edit this page on GitHub`);
  }

  const body = edit.body.replace(/\r\n?/g, "\n").trimEnd();
  if (body === text.replace(/\r\n/g, "\n").trimEnd()) return newHead + gap + text;
  return newHead + gap + (body ? body.replace(/\n/g, eol) + eol : "");
}
