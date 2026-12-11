import { Marked } from "marked";
import type { LinkIndex } from "./db.server";

const marked = new Marked({ gfm: true });

const WIKI_LINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g;
const WIKI_LINK_TRAIL = new RegExp(WIKI_LINK.source + "([a-z]+)?", "g");

/**
 * Render a markdown body to HTML, turning Obsidian links into site links: [[Slug]] and
 * [[Slug|label]] point at the game, mechanic or entity page, and unknown targets stay as plain text.
 *
 * Only the owner's markdown is rendered today, so raw HTML passes through. Before anyone
 * else can write, run the output through a sanitizer (e.g. sanitize-html).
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
  return marked.parse(withLinks, { async: false });
}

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
