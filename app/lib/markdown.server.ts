import { Marked } from "marked";
import sanitizeHtml from "sanitize-html";
import type { LinkIndex } from "./db.server";

const marked = new Marked({ gfm: true });

const WIKI_LINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g;
const WIKI_LINK_TRAIL = new RegExp(WIKI_LINK.source + "([a-z]+)?", "g");

/**
 * Render a markdown body to HTML, turning Obsidian links into site links: [[Slug]] and
 * [[Slug|label]] point at the game, mechanic or entity page, and unknown targets stay as plain text.
 *
 * The output is sanitized: game text comes partly from IGDB and BoardGameGeek, which anyone can
 * edit, so scripts, event handlers and javascript: links are stripped whatever the source.
 */
export function renderMarkdown(md: string | null | undefined, links: LinkIndex, gameSlug?: string): string {
  if (!md) return "";
  const withLinks = md.replace(WIKI_LINK_TRAIL, (_all, rawTarget: string, label?: string, trail = "") => {
    const target = rawTarget.trim();
    const hit = links.resolve(target, gameSlug);
    // Link trail, as on MediaWiki: "[[Portal-Mouth]]s" links the whole word "Portal Mouths".
    const text = (label?.trim() || hit?.title || target.replace(/-/g, " ")) + trail;
    if (!hit) return `<span class="new" title="No page yet">${escapeHtml(text)}</span>`;
    // Red link, as on any wiki: the page is referenced but not written.
    if (hit.missing) return `<a class="new" href="${hit.href}" title="${escapeHtml(text)} (not written yet)">${escapeHtml(text)}</a>`;
    return `[${text}](${hit.href})`;
  });
  return sanitizeHtml(marked.parse(withLinks, { async: false }), SANITIZE);
}

/** What marked produces from markdown, plus the wiki's own link markup; nothing that runs code. */
const SANITIZE: sanitizeHtml.IOptions = {
  allowedTags: [
    ...sanitizeHtml.defaults.allowedTags, // headings, lists, tables, code, emphasis, links…
    "img",
    "del",
    "input",
  ],
  allowedAttributes: {
    a: ["href", "title", "class"],
    span: ["class", "title"],
    img: ["src", "alt", "title", "width", "height"],
    code: ["class"],
    th: ["align"],
    td: ["align"],
    ol: ["start"],
    input: ["type", "checked", "disabled"], // GFM task lists
  },
  allowedSchemes: ["http", "https", "mailto"],
  allowedSchemesByTag: { img: ["https"] },
  allowProtocolRelative: false,
  exclusiveFilter: (frame) => frame.tag === "input" && frame.attribs.type !== "checkbox",
};

/** First paragraph as plain text, for meta descriptions and card blurbs. */
export function plainExcerpt(md: string | null | undefined, max = 180): string {
  if (!md) return "";
  const text = md
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(WIKI_LINK, (_a, target: string, label?: string) => label ?? target.replace(/-/g, " "))
    // A bullet list reads as one sentence: "- Melee\n- Projectiles" → "Melee; Projectiles".
    .replace(/^\s*[-*+]\s+/, "")
    .replace(/\n\s*[-*+]\s+/g, "; ")
    .replace(/[*_`#>]/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .find(Boolean) ?? "";
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}
