/**
 * Fill `approximate-time` (hours, main story + side content) into existing game files from
 * IGDB's time-to-beat data. Only touches games that have an igdb-id and no time yet; pass
 * --force to refresh times that are already there. Run `npm run sync` afterwards.
 *
 *   npm run backfill:time [-- --force]
 */
import "dotenv/config";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { contentRoot } from "../content/io.js";
import { approximateHours, fetchTimeToBeats } from "../igdb/client.js";

const DIR = join(contentRoot(), "lib/games");
const force = process.argv.includes("--force");

const FRONTMATTER = /^---\n([\s\S]*?)\n---/;

function setField(text: string, hours: number): string {
  const fm = text.match(FRONTMATTER);
  if (!fm) return text;
  const body = /^approximate-time:.*$/m.test(fm[1])
    ? fm[1].replace(/^approximate-time:.*$/m, `approximate-time: ${hours}`)
    : `${fm[1]}\napproximate-time: ${hours}`;
  return text.replace(FRONTMATTER, `---\n${body}\n---`);
}

async function main() {
  const todo = new Map<number, string[]>(); // igdb id → files (duplicates share an id)
  for (const file of readdirSync(DIR).filter((f) => f.endsWith(".md"))) {
    const text = readFileSync(join(DIR, file), "utf8");
    const fm = text.match(FRONTMATTER)?.[1] ?? "";
    const id = fm.match(/^igdb-id:\s*(\d+)\s*$/m)?.[1];
    const has = /^approximate-time:\s*\S+/m.test(fm);
    if (id && (force || !has)) todo.set(Number(id), [...(todo.get(Number(id)) ?? []), file]);
  }
  console.log(`Looking up ${[...todo.values()].flat().length} games on IGDB...`);

  const times = await fetchTimeToBeats([...todo.keys()]);
  let written = 0;
  const missing: string[] = [];
  for (const [id, files] of todo) {
    const hours = approximateHours(times.get(id));
    for (const file of files) {
      if (hours == null) {
        missing.push(file.replace(/\.md$/, ""));
        continue;
      }
      const path = join(DIR, file);
      const before = readFileSync(path, "utf8");
      const after = setField(before, hours);
      if (after !== before) {
        writeFileSync(path, after);
        written++;
      }
    }
  }
  console.log(`Wrote approximate-time to ${written} files.`);
  if (missing.length) console.log(`No IGDB time for ${missing.length}: ${missing.join(", ")}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
