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
