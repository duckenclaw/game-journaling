import path from "node:path";
import { globSync } from "glob";
import { and, eq, notInArray, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Database } from "../db/index.js";
import * as schema from "../db/schema.js";
import { contentRoot } from "../content/io.js";
import { parseMarkdownFile, splitAtDepth } from "./parser.js";
import { parseCsvFile } from "./csv-parser.js";
import { parseWikiLink, slugFromPath, toSlug } from "./wiki-link.js";
import {
  gameFrontmatterSchema,
  studioFrontmatterSchema,
  publisherFrontmatterSchema,
  mechanicFrontmatterSchema,
  entityFrontmatterSchema,
} from "./validators.js";

// Markdown in lib/ is the source of truth for now: every sync makes the database match it,
// writing only rows whose content changed so updated_at stays meaningful.

// ──────────────────────────────────────────────
// Types
// ──────────────────────────────────────────────

type EntityType = "game" | "studio" | "publisher" | "designer" | "mechanic" | "entity" | "library" | "usage";

export interface EntityCounts {
  created: number;
  updated: number;
  unchanged: number;
  deleted: number;
}

export interface Change {
  entity: string;
  entityType: EntityType;
  fields: string[];
}

export interface SyncReport {
  counts: Record<EntityType, EntityCounts>;
  changes: Change[];
  warnings: string[];
  errors: string[];
}

interface GameRecord {
  row: {
    slug: string;
    title: string;
    igdbId: number | null;
    coverImageId: string | null;
    bggId: number | null;
    imageUrl: string | null;
    engine: string | null;
    release: string | null;
    releasePrecision: string | null;
    releaseHuman: string | null;
    approximateHours: number | null;
    genres: string[];
    modes: string[];
    tags: string[];
    perspectives: string[];
    designers: string[];
    gameplayMd: string | null;
    synopsisMd: string | null;
    sourceFile: string;
  };
  directorSlug: string | null;
  developerSlugs: string[];
  publisherSlugs: string[];
  entry: {
    status: schema.GameStatus | null;
    platform: string | null;
    reviewMd: string | null;
    notesMd: string | null;
  };
}

interface MechanicRecord {
  row: {
    slug: string;
    title: string;
    category: string | null;
    aliases: string[];
    tags: string[];
    definitionMd: string | null;
    sourceFile: string | null;
  };
  relatedSlugs: string[];
  usages: { gameSlug: string; bodyMd: string | null }[];
}

interface EntityRecord {
  row: {
    slug: string;
    kind: schema.EntityKind;
    title: string;
    descriptionMd: string | null;
    behaviourMd: string | null;
    counterplayMd: string | null;
    notesMd: string | null;
    sourceFile: string;
  };
  gameSlug: string;
  variantOfSlug: string | null;
  mechanicSlugs: string[];
}

/** A per-game mechanic note written in the game file instead of the mechanic file. */
interface GameNote {
  gameSlug: string;
  mechanicName: string;
  bodyMd: string | null;
}

export { contentRoot } from "../content/io.js";

// ──────────────────────────────────────────────
// Sync engine
// ──────────────────────────────────────────────

export async function syncAll(db: Database, ownerHandle: string, root = contentRoot()): Promise<SyncReport> {
  const report: SyncReport = {
    counts: Object.fromEntries(
      ["game", "studio", "publisher", "designer", "mechanic", "entity", "library", "usage"].map((t) => [
        t,
        { created: 0, updated: 0, unchanged: 0, deleted: 0 },
      ]),
    ) as SyncReport["counts"],
    changes: [],
    warnings: [],
    errors: [],
  };

  const content = readContent(root, report);

  await db.transaction(async (tx) => {
    const [owner] = await tx
      .insert(schema.users)
      .values({ handle: ownerHandle })
      .onConflictDoUpdate({ target: schema.users.handle, set: { handle: ownerHandle } })
      .returning({ id: schema.users.id });

    const designerIds = await upsertBySlug(tx, schema.designers, content.designers, "designer", report);

    const studioIds = await upsertBySlug(
      tx,
      schema.studios,
      content.studios.map((s) => ({ ...s.row, directorId: lookup(designerIds, s.directorSlug) })),
      "studio",
      report,
    );

    const publisherIds = await upsertBySlug(
      tx,
      schema.publishers,
      content.publishers.map((p) => p.row),
      "publisher",
      report,
    );

    const gameIds = await upsertBySlug(
      tx,
      schema.games,
      content.games.map((g) => ({ ...g.row, directorId: lookup(designerIds, g.directorSlug) })),
      "game",
      report,
    );

    // ── Library: the owner's status, platform and review per game ──

    const existingEntries = await tx
      .select()
      .from(schema.libraryEntries)
      .where(eq(schema.libraryEntries.userId, owner.id));
    const entriesByGame = new Map(existingEntries.map((e) => [e.gameId, e]));

    for (const game of content.games) {
      const gameId = gameIds.get(game.row.slug)!;
      const incoming = { userId: owner.id, gameId, ...game.entry };
      const existing = entriesByGame.get(gameId);
      if (!existing) {
        await tx.insert(schema.libraryEntries).values(incoming);
        report.counts.library.created++;
        continue;
      }
      const fields = changedFields(existing, game.entry);
      if (fields.length) {
        await tx
          .update(schema.libraryEntries)
          .set({ ...game.entry, updatedAt: new Date() })
          .where(and(eq(schema.libraryEntries.userId, owner.id), eq(schema.libraryEntries.gameId, gameId)));
        report.counts.library.updated++;
        report.changes.push({ entity: game.row.slug, entityType: "library", fields });
      } else {
        report.counts.library.unchanged++;
      }
    }
    // Games deleted above already cascaded their entries away.

    // ── Derived junctions: rebuilt from scratch, they carry no content of their own ──

    const developerPairs = new Set<string>();
    const publisherPairs = new Set<string>();
    for (const game of content.games) {
      for (const s of game.developerSlugs) developerPairs.add(`${game.row.slug}\0${s}`);
      for (const p of game.publisherSlugs) publisherPairs.add(`${game.row.slug}\0${p}`);
    }
    for (const studio of content.studios) {
      for (const g of studio.gameSlugs) developerPairs.add(`${g}\0${studio.row.slug}`);
    }
    for (const publisher of content.publishers) {
      for (const g of publisher.gameSlugs) publisherPairs.add(`${g}\0${publisher.row.slug}`);
    }

    await tx.delete(schema.gameDevelopers);
    await insertPairs(tx, schema.gameDevelopers, developerPairs, gameIds, studioIds, "gameId", "studioId");

    await tx.delete(schema.gamePublishers);
    await insertPairs(tx, schema.gamePublishers, publisherPairs, gameIds, publisherIds, "gameId", "publisherId");

    await tx.delete(schema.publisherStudios);
    await insertPairs(
      tx,
      schema.publisherStudios,
      new Set(content.publishers.flatMap((p) => p.studioSlugs.map((s) => `${p.row.slug}\0${s}`))),
      publisherIds,
      studioIds,
      "publisherId",
      "studioId",
    );

    await tx.delete(schema.relatedStudios);
    await insertPairs(
      tx,
      schema.relatedStudios,
      new Set(content.studios.flatMap((s) => s.relatedSlugs.map((r) => `${s.row.slug}\0${r}`))),
      studioIds,
      studioIds,
      "studioId",
      "relatedStudioId",
    );

    // ── Mechanics ──

    const mechanicIds = await upsertBySlug(
      tx,
      schema.mechanics,
      content.mechanics.map((m) => ({ ...m.row, createdBy: owner.id })),
      "mechanic",
      report,
    );

    await tx.delete(schema.mechanicRelations);
    const relatedPairs = new Set<string>();
    for (const m of content.mechanics) {
      for (const r of m.relatedSlugs) {
        if (!mechanicIds.has(r)) {
          report.warnings.push(`Mechanic ${m.row.slug}: related mechanic [[${r}]] has no file`);
          continue;
        }
        relatedPairs.add(`${m.row.slug}\0${r}`);
      }
    }
    await insertPairs(tx, schema.mechanicRelations, relatedPairs, mechanicIds, mechanicIds, "mechanicId", "relatedId");

    // ── Usages: how each mechanic shows up in each game ──

    const existingUsages = await tx.select().from(schema.gameMechanics);
    const usageKey = (gameId: number, mechanicId: number) => `${gameId}:${mechanicId}`;
    const usagesByKey = new Map(existingUsages.map((u) => [usageKey(u.gameId, u.mechanicId), u]));
    const seenUsages = new Set<string>();

    for (const m of content.mechanics) {
      const mechanicId = mechanicIds.get(m.row.slug)!;
      for (const usage of m.usages) {
        const gameId = gameIds.get(usage.gameSlug);
        if (gameId == null) {
          report.warnings.push(`Mechanic ${m.row.slug}: game [[${usage.gameSlug}]] has no file or CSV row`);
          continue;
        }
        const key = usageKey(gameId, mechanicId);
        if (seenUsages.has(key)) {
          report.warnings.push(`Mechanic ${m.row.slug}: [[${usage.gameSlug}]] appears twice; keeping the first`);
          continue;
        }
        seenUsages.add(key);

        const existing = usagesByKey.get(key);
        if (!existing) {
          await tx
            .insert(schema.gameMechanics)
            .values({ gameId, mechanicId, bodyMd: usage.bodyMd, authorId: owner.id });
          report.counts.usage.created++;
        } else if (existing.bodyMd !== usage.bodyMd) {
          await tx
            .update(schema.gameMechanics)
            .set({ bodyMd: usage.bodyMd, updatedAt: new Date() })
            .where(and(eq(schema.gameMechanics.gameId, gameId), eq(schema.gameMechanics.mechanicId, mechanicId)));
          report.counts.usage.updated++;
          report.changes.push({ entity: `${m.row.slug} × ${usage.gameSlug}`, entityType: "usage", fields: ["bodyMd"] });
        } else {
          report.counts.usage.unchanged++;
        }
      }
    }

    for (const [key, u] of usagesByKey) {
      if (seenUsages.has(key)) continue;
      await tx
        .delete(schema.gameMechanics)
        .where(and(eq(schema.gameMechanics.gameId, u.gameId), eq(schema.gameMechanics.mechanicId, u.mechanicId)));
      report.counts.usage.deleted++;
    }

    // ── Entities: enemies, bosses and obstacles of one game ──

    const entityRows = content.entities.filter((e) => {
      if (gameIds.has(e.gameSlug)) return true;
      report.warnings.push(`Entity ${e.row.slug}: game [[${e.gameSlug}]] has no file or CSV row; skipped`);
      return false;
    });
    const entityIds = await upsertBySlug(
      tx,
      schema.entities,
      entityRows.map((e) => ({ ...e.row, gameId: gameIds.get(e.gameSlug)!, authorId: owner.id })),
      "entity",
      report,
    );

    // variant-of points at another entity, so it can only be set once every entity has an id.
    const currentVariants = new Map(
      (await tx.select({ id: schema.entities.id, v: schema.entities.variantOfId }).from(schema.entities)).map((r) => [r.id, r.v]),
    );
    for (const e of entityRows) {
      const id = entityIds.get(e.row.slug)!;
      let variantOfId: number | null = null;
      if (e.variantOfSlug) {
        variantOfId = entityIds.get(e.variantOfSlug) ?? null;
        if (variantOfId == null) report.warnings.push(`Entity ${e.row.slug}: variant-of [[${e.variantOfSlug}]] has no file`);
      }
      if ((currentVariants.get(id) ?? null) !== variantOfId) {
        await tx.update(schema.entities).set({ variantOfId }).where(eq(schema.entities.id, id));
      }
    }

    const entityMechanicPairs = new Set<string>();
    for (const e of entityRows) {
      for (const m of e.mechanicSlugs) {
        if (!mechanicIds.has(m)) {
          report.warnings.push(`Entity ${e.row.slug}: mechanic [[${m}]] has no file`);
          continue;
        }
        entityMechanicPairs.add(`${e.row.slug}\0${m}`);
      }
    }
    await tx.delete(schema.entityMechanics);
    await insertPairs(tx, schema.entityMechanics, entityMechanicPairs, entityIds, mechanicIds, "entityId", "mechanicId");
  });

  return report;
}

// ──────────────────────────────────────────────
// Reading lib/
// ──────────────────────────────────────────────

function readContent(root: string, report: SyncReport) {
  // Paths stay relative to the content root, so source_file reads "lib/games/Neva.md" everywhere.
  const files = (pattern: string) => globSync(pattern, { cwd: root }).sort();
  const parse = (rel: string) => parseMarkdownFile(path.join(root, rel));

  const csvTitles = new Map<string, string>();
  const csvGames: ReturnType<typeof parseCsvFile> = [];
  try {
    for (const g of parseCsvFile(path.join(root, "lib/games.csv"))) {
      csvGames.push(g);
      csvTitles.set(g.slug, g.row.name);
    }
  } catch (err) {
    report.errors.push(`CSV parse error: ${err}`);
  }

  const referencedDesigners = new Set<string>();
  const referencedStudios = new Set<string>();
  const referencedPublishers = new Set<string>();

  // ── Games ──

  const games = new Map<string, GameRecord>();
  const gameNotes: GameNote[] = [];

  for (const filePath of files("lib/games/*.md")) {
    const slug = slugFromPath(filePath);
    try {
      const parsed = parse(filePath);
      gameNotes.push(...readGameMechanics(slug, parsed.rawContent, report));
      const result = gameFrontmatterSchema.safeParse(parsed.frontmatter);
      if (!result.success) {
        const issue = result.error.issues[0];
        report.warnings.push(
          `Game ${filePath}: invalid frontmatter (${issue.path.join(".")}: ${issue.message}), synced as a stub`,
        );
      }
      const fm = result.success ? result.data : null;

      fm?.developer.forEach((s) => referencedStudios.add(s));
      fm?.publisher.forEach((p) => referencedPublishers.add(p));
      if (fm?.director) referencedDesigners.add(fm.director);

      games.set(slug, {
        row: {
          slug,
          title: fm?.title ?? csvTitles.get(toSlug(slug)) ?? slug.replace(/-/g, " "),
          igdbId: fm?.["igdb-id"] ?? null,
          coverImageId: fm?.cover ?? null,
          bggId: fm?.["bgg-id"] ?? null,
          imageUrl: fm?.image ?? null,
          engine: fm?.engine ?? null,
          release: fm?.release ?? null,
          releasePrecision: fm?.["release-precision"] ?? null,
          releaseHuman: fm?.["release-human"] ?? null,
          approximateHours: fm?.["approximate-time"] ?? null,
          genres: fm?.["game-genre"] ?? [],
          modes: fm?.["game-modes"] ?? [],
          tags: fm?.["game-genre-tags"] ?? [],
          perspectives: fm?.["player-perspective"] ?? [],
          designers: fm?.designers ?? [],
          gameplayMd: parsed.sections.gameplay ?? null,
          synopsisMd: parsed.sections.synopsis ?? null,
          sourceFile: filePath,
        },
        directorSlug: fm?.director ?? null,
        developerSlugs: fm?.developer ?? [],
        publisherSlugs: fm?.publisher ?? [],
        entry: {
          status: fm?.status ?? null,
          platform: fm?.platform ?? null,
          reviewMd: parsed.sections.review ?? null,
          notesMd: parsed.sections.notes ?? null,
        },
      });
    } catch (err) {
      report.errors.push(`Error reading game ${filePath}: ${err}`);
    }
  }

  // CSV rows without a markdown file still belong in the list. Older files keep punctuation
  // the CSV slug drops ("Another-Crab's-Treasure"), so compare normalized slugs.
  const fileSlugs = new Set([...games.keys()].map(toSlug));
  for (const { slug, row } of csvGames) {
    if (fileSlugs.has(slug)) continue;
    games.set(slug, {
      row: {
        slug,
        title: row.name,
        igdbId: null,
        coverImageId: null,
        bggId: null,
        imageUrl: null,
        engine: null,
        release: null,
        releasePrecision: null,
        releaseHuman: null,
        approximateHours: null,
        genres: [],
        modes: [],
        tags: [],
        perspectives: [],
        designers: [],
        gameplayMd: null,
        synopsisMd: null,
        sourceFile: "lib/games.csv",
      },
      directorSlug: null,
      developerSlugs: [],
      publisherSlugs: [],
      entry: { status: row.status, platform: row.platform, reviewMd: null, notesMd: row.notes },
    });
  }

  // Two files claiming one IGDB/BGG game would break the unique indexes; keep the first.
  for (const key of ["igdbId", "bggId"] as const) {
    const seen = new Map<number, string>();
    for (const game of games.values()) {
      const id = game.row[key];
      if (id == null) continue;
      if (seen.has(id)) {
        const field = key === "igdbId" ? "igdb-id" : "bgg-id";
        report.warnings.push(`Game ${game.row.slug}: ${field} ${id} already used by ${seen.get(id)}; ignored`);
        game.row[key] = null;
      } else {
        seen.set(id, game.row.slug);
      }
    }
  }

  // ── Studios ──

  const studios = new Map<
    string,
    { row: { slug: string; overviewMd: string | null; sourceFile: string | null }; directorSlug: string | null; gameSlugs: string[]; relatedSlugs: string[] }
  >();

  for (const filePath of files("lib/studios/*.md")) {
    const slug = slugFromPath(filePath);
    try {
      const parsed = parse(filePath);
      const result = studioFrontmatterSchema.safeParse(parsed.frontmatter);
      const fm = result.success ? result.data : null;
      if (fm?.director) referencedDesigners.add(fm.director);
      fm?.studios.forEach((s) => referencedStudios.add(s));
      studios.set(slug, {
        row: { slug, overviewMd: parsed.sections.overview ?? null, sourceFile: filePath },
        directorSlug: fm?.director ?? null,
        gameSlugs: fm?.games ?? [],
        relatedSlugs: fm?.studios ?? [],
      });
    } catch (err) {
      report.errors.push(`Error reading studio ${filePath}: ${err}`);
    }
  }

  // ── Publishers ──

  const publishers = new Map<
    string,
    { row: { slug: string; overviewMd: string | null; sourceFile: string | null }; gameSlugs: string[]; studioSlugs: string[] }
  >();

  for (const filePath of files("lib/publishers/*.md")) {
    const slug = slugFromPath(filePath);
    try {
      const parsed = parse(filePath);
      const result = publisherFrontmatterSchema.safeParse(parsed.frontmatter);
      const fm = result.success ? result.data : null;
      fm?.studios.forEach((s) => referencedStudios.add(s));
      publishers.set(slug, {
        row: { slug, overviewMd: parsed.sections.overview ?? null, sourceFile: filePath },
        gameSlugs: fm?.games ?? [],
        studioSlugs: fm?.studios ?? [],
      });
    } catch (err) {
      report.errors.push(`Error reading publisher ${filePath}: ${err}`);
    }
  }

  // ── Designers ──

  const designers = new Map<string, { slug: string; overviewMd: string | null; sourceFile: string | null }>();

  for (const filePath of files("lib/designers/*.md")) {
    const slug = slugFromPath(filePath);
    try {
      const parsed = parse(filePath);
      designers.set(slug, { slug, overviewMd: parsed.sections.overview ?? null, sourceFile: filePath });
    } catch (err) {
      report.errors.push(`Error reading designer ${filePath}: ${err}`);
    }
  }

  // Referenced entities without a file still get a row, so links resolve.
  for (const slug of referencedDesigners) {
    if (!designers.has(slug)) designers.set(slug, { slug, overviewMd: null, sourceFile: null });
  }
  for (const slug of referencedStudios) {
    if (!studios.has(slug)) {
      studios.set(slug, { row: { slug, overviewMd: null, sourceFile: null }, directorSlug: null, gameSlugs: [], relatedSlugs: [] });
    }
  }
  for (const slug of referencedPublishers) {
    if (!publishers.has(slug)) {
      publishers.set(slug, { row: { slug, overviewMd: null, sourceFile: null }, gameSlugs: [], studioSlugs: [] });
    }
  }

  // ── Mechanics ──

  const mechanics: MechanicRecord[] = [];

  const gameSlugFor = (linked: string) => (games.has(linked) ? linked : toSlug(linked));

  for (const filePath of files("lib/mechanics/*.md")) {
    // Obsidian names new files after the link text ("Perfect Dodge.md"), so normalize.
    const slug = toSlug(slugFromPath(filePath));
    try {
      const parsed = parse(filePath);
      const result = mechanicFrontmatterSchema.safeParse(parsed.frontmatter);
      if (!result.success) {
        report.errors.push(`Mechanic ${filePath}: invalid frontmatter (needs "class: mechanic")`);
        continue;
      }
      const fm = result.data;

      const top = splitAtDepth(parsed.rawContent, 1);
      const section = (name: string) => top.find((s) => s.heading.toLowerCase() === name)?.body ?? "";

      const usages: MechanicRecord["usages"] = [];
      for (const sub of splitAtDepth(section("games"), 2)) {
        if (!/^\[\[.+\]\]$/.test(sub.heading)) {
          report.warnings.push(`Mechanic ${slug}: "## ${sub.heading}" under # Games is not a [[Game]] link; skipped`);
          continue;
        }
        usages.push({ gameSlug: gameSlugFor(parseWikiLink(sub.heading)), bodyMd: sub.body || null });
      }

      mechanics.push({
        row: {
          slug,
          title: fm.title ?? slug.replace(/-/g, " "),
          category: fm.category,
          aliases: fm.aliases,
          tags: fm.tags,
          definitionMd: section("definition") || null,
          sourceFile: filePath,
        },
        relatedSlugs: fm.related,
        usages,
      });
    } catch (err) {
      report.errors.push(`Error reading mechanic ${filePath}: ${err}`);
    }
  }

  // Notes from game files join the mechanic's own. A game file may name a mechanic that has no
  // file yet: it gets a placeholder page, like studios do, so the link works and shows as unwritten.
  const mechanicsBySlug = new Map(mechanics.map((m) => [m.row.slug, m]));
  for (const note of gameNotes) {
    const mSlug = toSlug(note.mechanicName);
    let mechanic = mechanicsBySlug.get(mSlug);
    if (!mechanic) {
      mechanic = {
        row: { slug: mSlug, title: note.mechanicName, category: null, aliases: [], tags: [], definitionMd: null, sourceFile: null },
        relatedSlugs: [],
        usages: [],
      };
      mechanics.push(mechanic);
      mechanicsBySlug.set(mSlug, mechanic);
    }
    const existing = mechanic.usages.find((u) => u.gameSlug === note.gameSlug);
    if (!existing) {
      mechanic.usages.push({ gameSlug: note.gameSlug, bodyMd: note.bodyMd });
    } else if (note.bodyMd) {
      if (existing.bodyMd) {
        report.warnings.push(
          `Game ${note.gameSlug}: note on [[${mSlug}]] is also in the mechanic file; keeping the mechanic file's`,
        );
      } else {
        existing.bodyMd = note.bodyMd;
      }
    }
  }

  // ── Entities ──

  const entities: EntityRecord[] = [];

  for (const filePath of files("lib/entities/*/*.md")) {
    const folder = path.basename(path.dirname(filePath));
    const name = toSlug(slugFromPath(filePath));
    try {
      const parsed = parse(filePath);
      const result = entityFrontmatterSchema.safeParse(parsed.frontmatter);
      if (!result.success) {
        const issue = result.error.issues[0];
        report.errors.push(`Entity ${filePath}: invalid frontmatter (${issue.path.join(".")}: ${issue.message})`);
        continue;
      }
      const fm = result.data;
      const gameSlug = gameSlugFor(fm.game || folder);
      const top = splitAtDepth(parsed.rawContent, 1);
      const section = (heading: string) => top.find((s) => s.heading.toLowerCase() === heading)?.body || null;
      entities.push({
        row: {
          slug: `${gameSlug}/${name}`,
          kind: fm.class,
          title: fm.title ?? name.replace(/-/g, " "),
          descriptionMd: section("description"),
          behaviourMd: section("behaviour") ?? section("behavior"),
          counterplayMd: section("counterplay"),
          notesMd: section("notes"),
          sourceFile: filePath,
        },
        gameSlug,
        variantOfSlug: fm["variant-of"] ? `${gameSlug}/${toSlug(fm["variant-of"])}` : null,
        mechanicSlugs: fm.mechanics.map(toSlug),
      });
    } catch (err) {
      report.errors.push(`Error reading entity ${filePath}: ${err}`);
    }
  }

  return {
    games: [...games.values()],
    studios: [...studios.values()],
    publishers: [...publishers.values()],
    designers: [...designers.values()],
    mechanics,
    entities,
  };
}

/**
 * A game file's "# Mechanics" section: "## [[Mechanic]]" subsections carry a note, bare
 * "[[Mechanic]]" lines before them just mark the mechanic as used. Other text is the game's
 * own overview and stays out of the notes.
 */
function readGameMechanics(gameSlug: string, rawContent: string, report: SyncReport): GameNote[] {
  const body = splitAtDepth(rawContent, 1).find((s) => s.heading.toLowerCase() === "mechanics")?.body;
  if (!body) return [];

  const notes: GameNote[] = [];
  const subsections = splitAtDepth(body, 2);
  const firstSub = body.search(/^##\s/m);
  const preamble = firstSub === -1 ? body : body.slice(0, firstSub);

  for (const line of preamble.split("\n")) {
    const m = line.trim().match(/^(?:[-*]\s+)?(\[\[[^\]]+\]\])$/);
    if (m) notes.push({ gameSlug, mechanicName: parseWikiLink(m[1]), bodyMd: null });
  }
  for (const sub of subsections) {
    if (!/^\[\[.+\]\]$/.test(sub.heading)) {
      report.warnings.push(`Game ${gameSlug}: "## ${sub.heading}" under # Mechanics is not a [[Mechanic]] link; skipped`);
      continue;
    }
    notes.push({ gameSlug, mechanicName: parseWikiLink(sub.heading), bodyMd: sub.body || null });
  }
  return notes;
}

// ──────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type SlugTable = PgTable & { id: PgColumn; slug: PgColumn; updatedAt: PgColumn };

/**
 * Make `table` hold exactly `rows`: delete slugs that are gone, update changed rows, insert
 * new slugs. Returns slug → id for every incoming row.
 */
async function upsertBySlug<Row extends { slug: string }>(
  tx: Tx,
  table: SlugTable,
  rows: Row[],
  entityType: EntityType,
  report: SyncReport,
): Promise<Map<string, number>> {
  const counts = report.counts[entityType];

  // Delete first: a removed row can hold a unique value (an IGDB id) that a kept row is
  // about to take, e.g. when one of two duplicate files is deleted.
  const keep = rows.map((r) => r.slug);
  const deleted = await tx
    .delete(table)
    .where(keep.length ? notInArray(table.slug, keep) : sql`true`)
    .returning({ slug: table.slug });
  counts.deleted += deleted.length;

  const existing = (await tx.select().from(table as PgTable)) as Array<Record<string, unknown> & { id: number; slug: string }>;
  const bySlug = new Map(existing.map((r) => [r.slug, r]));
  const ids = new Map<string, number>();
  const toInsert: Row[] = [];

  for (const row of rows) {
    const current = bySlug.get(row.slug);
    if (!current) {
      toInsert.push(row);
      continue;
    }
    ids.set(row.slug, current.id);
    const fields = changedFields(current, row);
    if (fields.length) {
      await tx
        .update(table)
        .set({ ...row, updatedAt: new Date() } as never)
        .where(eq(table.id, current.id));
      counts.updated++;
      report.changes.push({ entity: row.slug, entityType, fields });
    } else {
      counts.unchanged++;
    }
  }

  // Insert in chunks to stay well under Postgres' bind-parameter limit.
  for (let i = 0; i < toInsert.length; i += 200) {
    const inserted = (await tx
      .insert(table)
      .values(toInsert.slice(i, i + 200) as never)
      .returning({ id: table.id, slug: table.slug })) as { id: number; slug: string }[];
    for (const r of inserted) ids.set(r.slug, r.id);
    counts.created += inserted.length;
  }

  return ids;
}

async function insertPairs(
  tx: Tx,
  table: PgTable,
  pairs: Set<string>,
  leftIds: Map<string, number>,
  rightIds: Map<string, number>,
  leftKey: string,
  rightKey: string,
): Promise<void> {
  const values: Record<string, number>[] = [];
  for (const pair of pairs) {
    const [left, right] = pair.split("\0");
    const l = leftIds.get(left);
    const r = rightIds.get(right);
    // A studio or publisher may list a game that isn't in the catalog; there's nothing to link.
    if (l == null || r == null) continue;
    values.push({ [leftKey]: l, [rightKey]: r });
  }
  for (let i = 0; i < values.length; i += 500) {
    await tx.insert(table).values(values.slice(i, i + 500) as never).onConflictDoNothing();
  }
}

function lookup(ids: Map<string, number>, slug: string | null): number | null {
  return slug == null ? null : (ids.get(slug) ?? null);
}

function changedFields(existing: Record<string, unknown>, incoming: Record<string, unknown>): string[] {
  return Object.keys(incoming).filter((k) => serialize(existing[k]) !== serialize(incoming[k]));
}

function serialize(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
