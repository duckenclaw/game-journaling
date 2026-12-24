import fs from "node:fs";
import { parseFrontmatter } from "../content/frontmatter.js";

export interface ParsedMarkdown {
  frontmatter: Record<string, unknown>;
  sections: Record<string, string>;
  rawContent: string;
}

/**
 * Parse a markdown file's YAML frontmatter and split body content into named sections
 * based on markdown headings (e.g., "# Gameplay", "## Notes").
 */
export function parseMarkdownFile(filePath: string): ParsedMarkdown {
  const raw = fs.readFileSync(filePath, "utf-8");
  const { data, content } = parseFrontmatter(raw);

  const sections = splitContentSections(content);

  return {
    frontmatter: data,
    sections,
    rawContent: content,
  };
}

/**
 * Split markdown content into sections by heading.
 * "# Gameplay" → { gameplay: "..." }
 * "## Notes" → { notes: "..." }
 */
function splitContentSections(content: string): Record<string, string> {
  const sections: Record<string, string> = {};
  const headingRegex = /^#{1,3}\s+(.+)$/gm;

  const headings: { name: string; index: number }[] = [];
  let match: RegExpExecArray | null;

  while ((match = headingRegex.exec(content)) !== null) {
    headings.push({
      name: match[1].trim().toLowerCase(),
      index: match.index + match[0].length,
    });
  }

  for (let i = 0; i < headings.length; i++) {
    const start = headings[i].index;
    const end = i + 1 < headings.length ? headings[i + 1].index - (content.slice(0, headings[i + 1].index).match(/#{1,3}\s+.+$/m)?.[0]?.length ?? 0) : content.length;

    const sectionContent = content.slice(start, end).trim();
    if (sectionContent) {
      sections[headings[i].name] = sectionContent;
    }
  }

  return sections;
}

export interface HeadingSection {
  heading: string;
  body: string;
}

/**
 * Split markdown into sections at one exact heading depth, keeping deeper headings inside
 * the body. Text before the first heading is dropped.
 * splitAtDepth("# A\nx\n## B\ny\n# C\nz", 1) → [{A, "x\n## B\ny"}, {C, "z"}]
 */
export function splitAtDepth(content: string, depth: number): HeadingSection[] {
  const headingRegex = new RegExp(`^#{${depth}}\\s+(.+?)\\s*$`, "gm");
  const matches = [...content.matchAll(headingRegex)];

  return matches.map((match, i) => {
    const start = match.index! + match[0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index! : content.length;
    return { heading: match[1], body: content.slice(start, end).trim() };
  });
}
