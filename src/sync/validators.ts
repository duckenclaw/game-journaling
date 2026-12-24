import { z } from "zod/v4";
import { parseWikiLink } from "./wiki-link.js";
import { ENTITY_KINDS, MECHANIC_CATEGORIES } from "../content/categories.js";

// ──────────────────────────────────────────────
// Shared transforms
// ──────────────────────────────────────────────

/** Parse a single wiki-link "[[Name]]" → "Name" */
const wikiLinkSchema = z.string().transform((val) => parseWikiLink(val));

/** Accept a single wiki-link string or an array; always return string[] */
const optionalWikiLinkArray = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .nullable()
  .transform((val) => {
    if (val == null) return [];
    const arr = Array.isArray(val) ? val : [val];
    return arr.map(parseWikiLink);
  });

/** Accept a string or string[]; always return string[] */
const optionalStringArray = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .nullable()
  .transform((val) => {
    if (val == null) return [];
    return Array.isArray(val) ? val : [val];
  });

/** Normalize status values, handling known typos from games.csv */
const statusSchema = z
  .string()
  .optional()
  .nullable()
  .transform((val) => {
    if (!val) return null;
    const n = val.trim().toLowerCase();
    if (n === "finished") return "finished";
    if (n === "playing") return "playing";
    if (n === "played" || n === "started") return "played";
    if (n === "bought") return "bought";
    if (n.startsWith("not start")) return "not started"; // "not startedv", "not start"
    if (n === "not finished") return "played"; // reasonable mapping
    return null;
  });

/** Normalize platform values, handling known typos */
const platformSchema = z
  .string()
  .optional()
  .nullable()
  .transform((val) => {
    if (!val) return null;
    const trimmed = val.trim();
    if (trimmed === "Xbok 360") return "Xbox 360";
    return trimmed || null;
  });

// ──────────────────────────────────────────────
// Entity schemas
// ──────────────────────────────────────────────

/** Optional trimmed string; empty becomes null */
const optionalText = z
  .union([z.string(), z.number()])
  .optional()
  .nullable()
  .transform((v) => (v == null ? null : String(v).trim() || null));

/** File names a page had before it was renamed; "[[Links]]" work too. */
const formerNames = z
  .union([z.string(), z.number(), z.array(z.union([z.string(), z.number()]))])
  .optional()
  .nullable()
  .transform((v) => (v == null ? [] : [v].flat().map((n) => parseWikiLink(String(n).trim())).filter(Boolean)));

export const gameFrontmatterSchema = z.object({
  class: z.literal("game"),
  "former-names": formerNames,
  title: optionalText,
  "igdb-id": z.coerce.number().int().positive().optional().nullable().catch(null),
  cover: optionalText,
  "bgg-id": z.coerce.number().int().positive().optional().nullable().catch(null),
  image: optionalText,
  status: statusSchema,
  "game-genre": optionalStringArray,
  "game-modes": optionalStringArray,
  "game-genre-tags": optionalStringArray,
  "player-perspective": optionalStringArray,
  designers: optionalStringArray, // people, for tabletop games (video games use director)
  platform: platformSchema,
  engine: z.string().optional().nullable().transform((v) => v?.trim() || null),
  developer: optionalWikiLinkArray,
  publisher: optionalWikiLinkArray,
  director: wikiLinkSchema.optional().nullable(),
  release: z
    .union([z.string(), z.date(), z.number()])
    .optional()
    .nullable()
    .transform((val) => {
      if (!val) return null;
      if (typeof val === "number") return String(val); // a bare year: release: 2001
      if (val instanceof Date) {
        return val.toISOString().split("T")[0];
      }
      const trimmed = val.trim();
      if (trimmed === "YYYY-MM-DD" || trimmed === "") return null;
      return trimmed;
    }),
  // How precise the release date actually is. IGDB stores "2026" as
  // 31 Dec 2026, so without this a placeholder is indistinguishable
  // from a confirmed date.
  "release-precision": z
    .enum(["day", "month", "quarter", "year", "tba"])
    .optional()
    .nullable()
    .catch(null)
    .transform((v) => v ?? null),
  "release-human": z
    .string()
    .optional()
    .nullable()
    .transform((v) => v?.trim() || null),
  // Hours for main story + side content. Accepts 12, 12.5 or "12h".
  "approximate-time": z
    .union([z.number(), z.string()])
    .optional()
    .nullable()
    .transform((v) => {
      const n = typeof v === "string" ? parseFloat(v) : v;
      return n != null && Number.isFinite(n) && n > 0 ? n : null;
    })
    .catch(null),
});

export const studioFrontmatterSchema = z.object({
  class: z.literal("studio"),
  director: wikiLinkSchema.optional().nullable(),
  games: optionalWikiLinkArray,
  studios: optionalWikiLinkArray,
});

export const publisherFrontmatterSchema = z.object({
  class: z.literal("publisher"),
  games: optionalWikiLinkArray,
  studios: optionalWikiLinkArray,
});

export const designerFrontmatterSchema = z
  .object({
    class: z.literal("designer"),
  })
  .passthrough();

export const mechanicFrontmatterSchema = z.object({
  class: z.literal("mechanic"),
  "former-names": formerNames,
  title: optionalText,
  category: z.enum(MECHANIC_CATEGORIES).optional().nullable().transform((v) => v ?? null),
  aliases: optionalStringArray,
  tags: optionalStringArray,
  related: optionalWikiLinkArray,
});

export const entityFrontmatterSchema = z.object({
  class: z.enum(ENTITY_KINDS),
  "former-names": formerNames,
  title: optionalText,
  game: wikiLinkSchema,
  mechanics: optionalWikiLinkArray,
  "variant-of": z
    .string()
    .optional()
    .nullable()
    .transform((v) => (v ? parseWikiLink(v) : null)),
});

export const csvRowSchema = z.object({
  name: z.string().transform((v) => v.trim()),
  status: statusSchema,
  platform: platformSchema,
  notes: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v?.trim() || null),
});

// ──────────────────────────────────────────────
// Inferred types
// ──────────────────────────────────────────────

export type GameFrontmatter = z.output<typeof gameFrontmatterSchema>;
export type StudioFrontmatter = z.output<typeof studioFrontmatterSchema>;
export type PublisherFrontmatter = z.output<typeof publisherFrontmatterSchema>;
export type DesignerFrontmatter = z.output<typeof designerFrontmatterSchema>;
export type MechanicFrontmatter = z.output<typeof mechanicFrontmatterSchema>;
export type EntityFrontmatter = z.output<typeof entityFrontmatterSchema>;
export type CsvRow = z.output<typeof csvRowSchema>;
