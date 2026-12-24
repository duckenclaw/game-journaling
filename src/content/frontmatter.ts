import fs from "node:fs";
import matter from "gray-matter";

// The only place that parses page headers. gray-matter picks a parser from the text after the
// opening "---" and would run "---js" headers as code, so anything but YAML is refused here.
// Don't call gray-matter directly elsewhere.

function refuse(): never {
  throw new Error("only YAML headers are allowed");
}

const engines = Object.fromEntries(
  ["javascript", "js", "json", "coffee", "coffeescript", "cson", "toml"].map((name) => [name, { parse: refuse, stringify: refuse }]),
);

export interface Frontmatter {
  data: Record<string, unknown>;
  content: string;
}

export function parseFrontmatter(raw: string): Frontmatter {
  const language = raw.match(/^\uFEFF?---(?!-)([^\r\n]*)/)?.[1].trim();
  if (language && language.toLowerCase() !== "yaml") refuse();
  // Passing options also skips gray-matter's cache, which returns an empty header the second
  // time it sees a file that failed to parse.
  const { data, content } = matter(raw, { language: "yaml", engines });
  return { data, content };
}

export function readFrontmatter(filePath: string): Frontmatter {
  return parseFrontmatter(fs.readFileSync(filePath, "utf-8"));
}

/**
 * Replace fields in a file's header and leave every other line as it is. Each field comes with its
 * complete lines, or none to remove it. New fields go after the one before them in the map, the
 * first after `after`, or else at the end.
 */
export function replaceHeaderFields(file: string, fields: Map<string, string[]>, after?: string[]): string {
  const end = file.search(/\n---[ \t]*(\r?\n|$)/);
  if (!file.startsWith("---") || end < 0) throw new Error("no header");
  const eol = file.slice(0, end + 1).includes("\r\n") ? "\r\n" : "\n";
  // Each block is a field with the lines that continue it (lists, folded text).
  const blocks: string[][] = [];
  for (const line of file.slice(0, end).replace(/\r$/, "").split(/\r?\n/)) {
    if (blocks.length > 1 && /^(\s|-\s|-$|$)/.test(line)) blocks.at(-1)!.push(line);
    else blocks.push([line]);
  }
  const find = (key: string) => blocks.findIndex((b) => b[0].startsWith(`${key}:`));

  let previous = after?.find((key) => find(key) >= 0);
  for (const [key, lines] of fields) {
    const at = find(key);
    if (at >= 0) blocks.splice(at, 1, ...(lines.length ? [lines] : []));
    else if (lines.length) blocks.splice(previous ? find(previous) + 1 : blocks.length, 0, lines);
    if (lines.length) previous = key;
  }
  return blocks.flat().join(eol) + (eol === "\r\n" ? "\r" : "") + file.slice(end);
}
