import { parseFrontmatter } from "../content/frontmatter.js";
import type { ResolvedGameData } from "../igdb/types.js";
import type { BggThing } from "../bgg/client.js";
import { toSlug } from "../sync/wiki-link.js";
import { fsIO, type ContentIO } from "../content/io.js";

// ──────────────────────────────────────────────
// Game markdown
// ──────────────────────────────────────────────

export interface GameWriteOptions {
  status: string | null;
  platform: string | null;
}

/**
 * Write a game markdown file matching the Atomic-Heart.md format.
 * Uses manual YAML construction to ensure exact formatting with wiki-links.
 */
export function writeGameMarkdown(
  slug: string,
  data: ResolvedGameData,
  options: GameWriteOptions,
  io: ContentIO = fsIO(),
): void {
  const filePath = `lib/games/${slug}.md`;

  // Build YAML frontmatter manually to ensure correct formatting
  const lines: string[] = ["---"];

  lines.push("class: game");
  lines.push(...formerNamesLines(io, filePath));
  lines.push(`title: ${yamlString(data.name)}`);
  lines.push(`igdb-id: ${data.igdbId || ""}`);
  lines.push(`cover: ${data.coverImageId ?? ""}`);
  lines.push(`status: ${options.status ?? "not started"}`);

  // Array fields — use YAML list syntax
  lines.push(...yamlArray("game-genre", data.genres));
  lines.push(...yamlArray("game-modes", data.gameModes));
  lines.push(...yamlArray("game-genre-tags", data.keywords));
  lines.push(...yamlArray("game-themes", data.themes));
  lines.push(...yamlArray("player-perspective", data.playerPerspectives));

  lines.push(`platform: ${options.platform ?? ""}`);

  lines.push(`engine: ${yamlString(data.engine ?? "")}`);

  // Wiki-link arrays for developer/publisher (slugified for filename matching)
  lines.push(...yamlWikiLinkArray("developer", data.developers.map(toSlug)));
  lines.push(...yamlWikiLinkArray("publisher", data.publishers.map(toSlug)));

  // Director — TODO: requires Wikipedia scraping
  lines.push("director:");

  // Release date
  lines.push(`release: ${data.releaseDate ?? "YYYY-MM-DD"}`);
  lines.push(`release-precision: ${data.releasePrecision ?? ""}`);
  lines.push(`release-human: ${data.releaseHuman ? `"${data.releaseHuman}"` : ""}`);
  // Hours to finish the main story plus side content (IGDB "normally"); edit by hand if you like.
  lines.push(`approximate-time: ${data.approximateHours ?? ""}`);

  lines.push("---");

  // Content sections
  lines.push("");
  lines.push("# Gameplay");
  if (data.summary) {
    lines.push(data.summary);
  }

  lines.push("");
  lines.push("# Synopsis");
  if (data.storyline) {
    lines.push(data.storyline);
  }

  lines.push("");
  lines.push(writtenSections(io, filePath));

  io.write(filePath, lines.join("\n") + "\n");
}

// ──────────────────────────────────────────────
// Tabletop game markdown (BoardGameGeek)
// ──────────────────────────────────────────────

/**
 * Write a tabletop game file from BGG data, in the same shape as video game files so the
 * wiki treats them alike: categories become genres, BGG mechanics become tags, publishers
 * are wiki-links. Review and Notes in an existing file are kept.
 */
export function writeTabletopMarkdown(
  slug: string,
  thing: BggThing,
  options: GameWriteOptions,
  io: ContentIO = fsIO(),
): void {
  const filePath = `lib/games/${slug}.md`;

  const players =
    thing.minPlayers && thing.maxPlayers
      ? thing.minPlayers === thing.maxPlayers
        ? `${thing.minPlayers} players`
        : `${thing.minPlayers}–${thing.maxPlayers} players`
      : null;

  const lines: string[] = ["---"];
  lines.push("class: game");
  lines.push(...formerNamesLines(io, filePath));
  lines.push(`title: ${yamlString(thing.name)}`);
  lines.push(`bgg-id: ${thing.id}`);
  lines.push(`image: ${thing.image ?? ""}`);
  lines.push(`status: ${options.status ?? "not started"}`);
  lines.push(...yamlArray("game-genre", thing.categories));
  lines.push(...yamlArray("game-modes", [players, thing.playingTime ? `${thing.playingTime} min` : null].filter((v): v is string => !!v)));
  lines.push(...yamlArray("game-genre-tags", thing.mechanics));
  lines.push(...yamlArray("designers", thing.designers));
  lines.push(`platform: ${options.platform ?? "Tabletop"}`);
  lines.push(...yamlWikiLinkArray("publisher", thing.publishers.slice(0, 3).map(toSlug)));
  lines.push(`release: ${thing.year ? yamlString(String(thing.year)) : ""}`);
  lines.push(`release-precision: ${thing.year ? "year" : ""}`);
  lines.push("---");

  lines.push("");
  lines.push("# Gameplay");
  const summary = bggSummary(thing.description);
  if (summary) lines.push(summary);

  lines.push("");
  lines.push("# Synopsis");
  lines.push("");

  lines.push(writtenSections(io, filePath));

  io.write(filePath, lines.join("\n") + "\n");
}

/** BGG descriptions run long; keep the first few paragraphs. */
function bggSummary(description: string | null): string | null {
  if (!description) return null;
  const paragraphs = description
    .split(/\n\s*\n|\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  let out = "";
  for (const p of paragraphs) {
    if (out && out.length + p.length > 1200) break;
    out += (out ? "\n\n" : "") + p;
  }
  return out || null;
}

// ──────────────────────────────────────────────
// Studio markdown
// ──────────────────────────────────────────────

/**
 * Write or update a studio markdown file.
 * Accumulative: merges new game links with existing ones.
 */
export function writeStudioMarkdown(
  slug: string,
  newGameSlugs: string[],
  io: ContentIO = fsIO(),
): void {
  const filePath = `lib/studios/${slug}.md`;

  // Read existing file if present and has content
  const existing = readExistingFrontmatter(io, filePath);

  // Merge game lists (deduplicate)
  const existingGames: string[] = existing?.games ?? [];
  const allGames = [...new Set([...existingGames, ...newGameSlugs])];

  // Preserve existing fields
  const existingStudios: string[] = existing?.studios ?? [];
  const director: string = existing?.director ?? "";

  const lines: string[] = ["---"];
  lines.push("class: studio");
  lines.push(`director: ${director ? `"[[${director}]]"` : ""}`);
  lines.push(...yamlWikiLinkArray("games", allGames));
  lines.push(...yamlWikiLinkArray("studios", existingStudios));
  lines.push("---");
  lines.push("# Overview");

  // Preserve existing overview text
  if (existing?.overviewText) {
    lines.push(existing.overviewText);
  }

  lines.push("");

  io.write(filePath, lines.join("\n"));
}

// ──────────────────────────────────────────────
// Publisher markdown
// ──────────────────────────────────────────────

/**
 * Write or update a publisher markdown file.
 * Accumulative: merges new game/studio links with existing ones.
 */
export function writePublisherMarkdown(
  slug: string,
  newGameSlugs: string[],
  newStudioSlugs: string[],
  io: ContentIO = fsIO(),
): void {
  const filePath = `lib/publishers/${slug}.md`;

  // Read existing file if present
  const existing = readExistingFrontmatter(io, filePath);

  // Merge lists
  const existingGames: string[] = existing?.games ?? [];
  const existingStudios: string[] = existing?.studios ?? [];
  const allGames = [...new Set([...existingGames, ...newGameSlugs])];
  const allStudios = [...new Set([...existingStudios, ...newStudioSlugs])];

  const lines: string[] = ["---"];
  lines.push("class: publisher");
  lines.push(...yamlWikiLinkArray("games", allGames));
  lines.push(...yamlWikiLinkArray("studios", allStudios));
  lines.push("---");
  lines.push("# Overview");

  if (existing?.overviewText) {
    lines.push(existing.overviewText);
  }

  lines.push("");

  io.write(filePath, lines.join("\n"));
}

// ──────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────

/**
 * The hand-written part of a game file: "# Mechanics", then "# Review" and "## Notes".
 * Regenerating must never lose writing, so every section of an existing file is kept except the
 * imported "# Gameplay" and "# Synopsis".
 */
function writtenSections(io: ContentIO, filePath: string): string {
  const body = (io.read(filePath) ?? "").replace(/^\uFEFF?---[\s\S]*?\n---[ \t]*(?=\r?\n|$)/, "");
  const kept = body
    .split(/^(?=# )/m)
    .filter((s) => s.startsWith("# ") && !/^# (Gameplay|Synopsis)\s*$/im.test(s.split("\n")[0]))
    .map((s) => s.trimEnd());
  const isMechanics = (s: string) => /^# Mechanics\s*$/i.test(s.split("\n")[0]);

  const mechanics = kept.filter(isMechanics);
  const rest = kept.filter((s) => !isMechanics(s));
  if (!mechanics.length) mechanics.push("# Mechanics");
  if (!rest.some((s) => /^# Review\s*$/i.test(s.split("\n")[0]))) rest.push("# Review\n\n## Notes");
  return [...mechanics, ...rest].join("\n\n");
}

/** Old names of a page, kept when its file is regenerated so renamed pages stay linked. */
function formerNamesLines(io: ContentIO, filePath: string): string[] {
  const raw = io.read(filePath);
  if (raw == null) return [];
  const names = [parseFrontmatter(raw).data["former-names"] ?? []].flat().map(String);
  return names.length ? yamlArray("former-names", names) : [];
}

/** Format a string array as YAML list */
function yamlArray(key: string, values: string[]): string[] {
  if (values.length === 0) return [`${key}:`];
  return [`${key}:`, ...values.map((v) => `  - ${yamlString(v)}`)];
}

/**
 * Quote a scalar when plain YAML would misread it: "nominee: 2016" would otherwise become a
 * map, "#1" a comment, "[x]" a list, "123" a number.
 */
export function yamlString(value: string): string {
  if (value === "") return "";
  const plainSafe = !/^[\s\-?:,\[\]{}#&*!|>'"%@`]|: |:$|\s#|^\d+(\.\d+)?$|^(true|false|yes|no|null|~)$|\s$/i.test(value);
  return plainSafe ? value : JSON.stringify(value);
}

/** Format a slug array as YAML list with wiki-links */
function yamlWikiLinkArray(key: string, slugs: string[]): string[] {
  if (slugs.length === 0) return [`${key}:`];
  return [`${key}:`, ...slugs.map((s) => `  - "[[${s}]]"`)];
}

interface ExistingFrontmatterData {
  games: string[];
  studios: string[];
  director: string | null;
  overviewText: string | null;
}

/**
 * Read existing frontmatter from a markdown file.
 * Returns null if file doesn't exist or is empty/stub.
 */
function readExistingFrontmatter(
  io: ContentIO,
  filePath: string,
): ExistingFrontmatterData | null {
  try {
    const raw = io.read(filePath);
    if (raw == null || raw.trim().length === 0) return null;

    const { data, content } = parseFrontmatter(raw);

    // Parse wiki-links from array fields
    const parseLinks = (val: unknown): string[] => {
      if (!val) return [];
      const arr = Array.isArray(val) ? val : [val];
      return arr.map((v: string) => {
        const match = String(v).match(/^\[\[(.+)\]\]$/);
        return match ? match[1] : String(v);
      });
    };

    // Parse director wiki-link
    const parseDirector = (val: unknown): string | null => {
      if (!val) return null;
      const s = String(val);
      const match = s.match(/^\[\[(.+)\]\]$/);
      return match ? match[1] : s;
    };

    // Extract overview text from content
    const overviewMatch = content.match(/^#\s+Overview\s*\n([\s\S]*?)(?=\n#|$)/m);
    const overviewText = overviewMatch?.[1]?.trim() || null;

    return {
      games: parseLinks(data.games),
      studios: parseLinks(data.studios),
      director: parseDirector(data.director),
      overviewText,
    };
  } catch {
    return null;
  }
}
