import { parseFrontmatter } from "./frontmatter.js";
import { toSlug } from "../sync/wiki-link.js";
import { yamlString } from "../generate/markdown-writer.js";
import { fsIO, type ContentIO } from "./io.js";
import type { EntityKindName, MechanicCategory } from "./categories.js";

// New mechanic and entity files start from lib/templates/*, so editing a template in Obsidian
// changes what the CLI and the admin page create. Frontmatter is rebuilt here (the template's
// keys are placeholders); the template's body is kept, with the definition filled in.

export interface MechanicInput {
  title: string;
  category?: MechanicCategory | null;
  aliases?: string[];
  tags?: string[];
  definition?: string;
}

export interface EntityInput {
  kind: EntityKindName;
  title: string;
  gameSlug: string;
  mechanics?: string[];
  variantOf?: string | null;
  description?: string;
}

export function mechanicPath(title: string): string {
  return `lib/mechanics/${toSlug(title)}.md`;
}

export function entityPath(gameSlug: string, title: string): string {
  return `lib/entities/${gameSlug}/${toSlug(title)}.md`;
}

function list(key: string, values: string[] = [], wikiLinks = false): string[] {
  const clean = values.map((v) => v.trim()).filter(Boolean);
  if (!clean.length) return [`${key}:`];
  return [`${key}:`, ...clean.map((v) => (wikiLinks ? `  - "[[${toSlug(v)}]]"` : `  - ${yamlString(v)}`))];
}

function templateBody(io: ContentIO, name: string, fallback: string): string {
  const raw = io.read(`lib/templates/${name}-template.md`);
  if (!raw) return fallback;
  // Placeholder links like "## [[Game-File-Name]]" would sync as broken links.
  return parseFrontmatter(raw).content.replace(/^\n+/, "").replace(/^#+ \[\[[\w-]*File-Name\]\]\s*$\n?/gm, "");
}

/** Put `text` under the first heading named `heading`, replacing whatever placeholder is there. */
function fillSection(body: string, heading: string, text: string | undefined): string {
  if (!text?.trim()) return body;
  const re = new RegExp(`(^# ${heading}[ \\t]*\\n)([\\s\\S]*?)(?=^# |$(?![\\s\\S]))`, "m");
  return re.test(body) ? body.replace(re, `$1${text.trim()}\n\n`) : `# ${heading}\n${text.trim()}\n\n${body}`;
}

export function mechanicFileContent(input: MechanicInput, io: ContentIO = fsIO()): string {
  const fm = [
    "---",
    "class: mechanic",
    `title: ${yamlString(input.title.trim())}`,
    `category: ${input.category ?? ""}`,
    ...list("aliases", input.aliases),
    ...list("tags", input.tags),
    "related:",
    "---",
  ];
  const body = fillSection(templateBody(io, "mechanic", "# Definition\n\n\n# Games\n"), "Definition", input.definition);
  return `${fm.join("\n")}\n${body.trimEnd()}\n`;
}

export function entityFileContent(input: EntityInput, io: ContentIO = fsIO()): string {
  const fm = [
    "---",
    `class: ${input.kind}`,
    `title: ${yamlString(input.title.trim())}`,
    `game: "[[${input.gameSlug}]]"`,
    ...list("mechanics", input.mechanics, true),
    `variant-of: ${input.variantOf?.trim() ? `"[[${toSlug(input.variantOf)}]]"` : ""}`,
    "---",
  ];
  const fallback = "# Description\n\n\n# Behaviour\n\n\n# Counterplay\n\n\n# Notes\n";
  const body = fillSection(templateBody(io, input.kind, fallback), "Description", input.description);
  return `${fm.join("\n")}\n${body.trimEnd()}\n`;
}
