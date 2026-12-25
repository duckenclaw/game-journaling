import { applyPatch, diffWordsWithSpace, structuredPatch } from "diff";

// What a proposal changes, for people to read, and moving that change onto a newer version of the page.

export interface DiffLine {
  kind: "same" | "old" | "new";
  parts: { text: string; changed: boolean }[];
}

const TIMEOUT = 1000; // ms; made-up text can make comparing very slow
const MAX_WORDS_LINE = 5000;

const patch = (before: string, after: string) => structuredPatch("page", "page", before, after, undefined, undefined, { context: 2, timeout: TIMEOUT });

/** Groups of changed lines with a little around them, or null when the texts are too different to compare. */
export function pageDiff(before: string, after: string): DiffLine[][] | null {
  const unix = (s: string) => s.replace(/\r\n/g, "\n");
  const result = patch(unix(before), unix(after));
  if (!result) return null;
  return result.hunks.map((hunk) => {
    const out: DiffLine[] = [];
    const lines = hunk.lines.filter((l) => !l.startsWith("\\")); // "\ No newline at end of file"
    for (let i = 0; i < lines.length; ) {
      if (lines[i][0] === " ") {
        out.push({ kind: "same", parts: [{ text: lines[i++].slice(1), changed: false }] });
        continue;
      }
      const old: string[] = [];
      const now: string[] = [];
      while (lines[i]?.[0] === "-") old.push(lines[i++].slice(1));
      while (lines[i]?.[0] === "+") now.push(lines[i++].slice(1));
      // Paragraphs are one line each, so show which words changed when the lines pair up.
      const pairs = old.length === now.length ? old.map((o, n) => words(o, now[n])) : [];
      old.forEach((text, n) => out.push({ kind: "old", parts: pairs[n]?.old ?? [{ text, changed: false }] }));
      now.forEach((text, n) => out.push({ kind: "new", parts: pairs[n]?.now ?? [{ text, changed: false }] }));
    }
    return out;
  });
}

function words(old: string, now: string) {
  if (Math.max(old.length, now.length) > MAX_WORDS_LINE) return undefined;
  const changes = diffWordsWithSpace(old, now, { timeout: 100 });
  if (!changes?.some((c) => !c.added && !c.removed && c.value.trim())) return undefined; // nothing in common
  const side = (skip: "added" | "removed") => changes.filter((c) => !c[skip]).map((c) => ({ text: c.value, changed: c.added || c.removed }));
  return { old: side("added"), now: side("removed") };
}

/** The same change made to a newer version of the page; null when both touched the same lines. */
export function carryOver(original: string, proposed: string, current: string): string | null {
  const change = patch(original, proposed);
  return (change && applyPatch(current, change)) || null;
}
