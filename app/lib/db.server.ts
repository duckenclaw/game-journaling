import { and, arrayContains, asc, count, desc, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import { db } from "../../src/db/index.js";
import * as t from "../../src/db/schema.js";
import { toSlug } from "../../src/sync/wiki-link.js";

export const OWNER = process.env.WIKI_OWNER ?? "sen";

export async function getUser(handle: string) {
  const [user] = await db.select().from(t.users).where(eq(t.users.handle, handle));
  return user ?? null;
}

// ──────────────────────────────────────────────
// Games
// ──────────────────────────────────────────────

/** Number of mechanic write-ups per game, used to badge games that have notes. */
const usageCounts = db
  .select({ gameId: t.gameMechanics.gameId, n: count().as("n") })
  .from(t.gameMechanics)
  .groupBy(t.gameMechanics.gameId)
  .as("usage_counts");

export async function getLibrary(userId: number) {
  return db
    .select({
      slug: t.games.slug,
      title: t.games.title,
      cover: t.games.coverImageId,
      image: t.games.imageUrl,
      release: t.games.release,
      hours: t.games.approximateHours,
      genres: t.games.genres,
      steamTags: t.games.steamTags,
      status: t.libraryEntries.status,
      platform: t.libraryEntries.platform,
      minutesPlayed: t.libraryEntries.minutesPlayed,
      developers: sql<string[]>`array(select s.slug from game_developers gd join studios s on s.id = gd.studio_id where gd.game_id = ${t.games.id} order by s.slug)`,
      publishers: sql<string[]>`array(select p.slug from game_publishers gp join publishers p on p.id = gp.publisher_id where gp.game_id = ${t.games.id} order by p.slug)`,
      hasReview: sql<boolean>`(${t.libraryEntries.reviewMd} is not null)`,
      mechanicCount: sql<number>`coalesce(${usageCounts.n}, 0)::int`,
    })
    .from(t.libraryEntries)
    .innerJoin(t.games, eq(t.games.id, t.libraryEntries.gameId))
    .leftJoin(usageCounts, eq(usageCounts.gameId, t.games.id))
    .where(eq(t.libraryEntries.userId, userId))
    .orderBy(asc(sql`lower(${t.games.title})`));
}

/** The current slug of a renamed page, so its old address can redirect. */
export async function renamedTo(table: typeof t.games | typeof t.mechanics | typeof t.entities, slug: string) {
  const [row] = await db.select({ slug: table.slug }).from(table).where(arrayContains(table.formerNames, [slug]));
  return row?.slug ?? null;
}

/** Platforms already in use, to suggest when editing an entry. */
export async function getPlatforms(): Promise<string[]> {
  const rows = await db
    .selectDistinct({ platform: t.libraryEntries.platform })
    .from(t.libraryEntries)
    .where(isNotNull(t.libraryEntries.platform))
    .orderBy(asc(t.libraryEntries.platform));
  return rows.map((r) => r.platform!);
}

export type LibraryGame = Awaited<ReturnType<typeof getLibrary>>[number];

export async function getGame(slug: string, userId: number) {
  const [game] = await db.select().from(t.games).where(eq(t.games.slug, slug));
  if (!game) return null;

  const [entry, developers, publishers, director, mechanics] = await Promise.all([
    db
      .select()
      .from(t.libraryEntries)
      .where(and(eq(t.libraryEntries.gameId, game.id), eq(t.libraryEntries.userId, userId)))
      .then((r) => r[0] ?? null),
    db
      .select({ slug: t.studios.slug })
      .from(t.gameDevelopers)
      .innerJoin(t.studios, eq(t.studios.id, t.gameDevelopers.studioId))
      .where(eq(t.gameDevelopers.gameId, game.id)),
    db
      .select({ slug: t.publishers.slug })
      .from(t.gamePublishers)
      .innerJoin(t.publishers, eq(t.publishers.id, t.gamePublishers.publisherId))
      .where(eq(t.gamePublishers.gameId, game.id)),
    game.directorId
      ? db
          .select({ slug: t.designers.slug })
          .from(t.designers)
          .where(eq(t.designers.id, game.directorId))
          .then((r) => r[0] ?? null)
      : null,
    db
      .select({
        slug: t.mechanics.slug,
        title: t.mechanics.title,
        category: t.mechanics.category,
        tags: t.mechanics.tags,
        bodyMd: t.gameMechanics.bodyMd,
      })
      .from(t.gameMechanics)
      .innerJoin(t.mechanics, eq(t.mechanics.id, t.gameMechanics.mechanicId))
      .where(eq(t.gameMechanics.gameId, game.id))
      .orderBy(asc(t.mechanics.title)),
  ]);

  const entities = await getEntitiesFor(eq(t.entities.gameId, game.id));
  return { game, entry, developers, publishers, director, mechanics, entities };
}

// ──────────────────────────────────────────────
// Mechanics
// ──────────────────────────────────────────────

export async function getMechanics() {
  const gameCounts = db
    .select({ mechanicId: t.gameMechanics.mechanicId, n: count().as("n") })
    .from(t.gameMechanics)
    .groupBy(t.gameMechanics.mechanicId)
    .as("game_counts");

  return db
    .select({
      slug: t.mechanics.slug,
      title: t.mechanics.title,
      category: t.mechanics.category,
      written: sql<boolean>`(${t.mechanics.sourceFile} is not null)`,
      aliases: t.mechanics.aliases,
      tags: t.mechanics.tags,
      definitionMd: t.mechanics.definitionMd,
      updatedAt: t.mechanics.updatedAt,
      gameCount: sql<number>`coalesce(${gameCounts.n}, 0)::int`,
    })
    .from(t.mechanics)
    .leftJoin(gameCounts, eq(gameCounts.mechanicId, t.mechanics.id))
    .orderBy(asc(sql`lower(${t.mechanics.title})`));
}

export async function getMechanic(slug: string) {
  const [mechanic] = await db.select().from(t.mechanics).where(eq(t.mechanics.slug, slug));
  if (!mechanic) return null;

  const [related, games] = await Promise.all([
    db
      .select({ slug: t.mechanics.slug, title: t.mechanics.title })
      .from(t.mechanicRelations)
      .innerJoin(t.mechanics, eq(t.mechanics.id, t.mechanicRelations.relatedId))
      .where(eq(t.mechanicRelations.mechanicId, mechanic.id)),
    db
      .select({
        slug: t.games.slug,
        title: t.games.title,
        cover: t.games.coverImageId,
        image: t.games.imageUrl,
        release: t.games.release,
        bodyMd: t.gameMechanics.bodyMd,
        author: t.users.handle,
      })
      .from(t.gameMechanics)
      .innerJoin(t.games, eq(t.games.id, t.gameMechanics.gameId))
      .leftJoin(t.users, eq(t.users.id, t.gameMechanics.authorId))
      .where(eq(t.gameMechanics.mechanicId, mechanic.id))
      .orderBy(asc(sql`lower(${t.games.title})`)),
  ]);

  const usedBy = await db
    .select({
      slug: t.entities.slug,
      title: t.entities.title,
      kind: t.entities.kind,
      gameSlug: t.games.slug,
      gameTitle: t.games.title,
    })
    .from(t.entityMechanics)
    .innerJoin(t.entities, eq(t.entities.id, t.entityMechanics.entityId))
    .innerJoin(t.games, eq(t.games.id, t.entities.gameId))
    .where(eq(t.entityMechanics.mechanicId, mechanic.id))
    .orderBy(asc(sql`lower(${t.games.title})`), asc(t.entities.kind), asc(t.entities.title));

  return { mechanic, related, games, usedBy };
}

// ──────────────────────────────────────────────
// Entities: enemies, bosses and obstacles of one game
// ──────────────────────────────────────────────

/** Entity cards with the mechanics each uses, for a game page. */
async function getEntitiesFor(where: SQL) {
  const rows = await db
    .select({
      id: t.entities.id,
      slug: t.entities.slug,
      title: t.entities.title,
      kind: t.entities.kind,
      descriptionMd: t.entities.descriptionMd,
      behaviourMd: t.entities.behaviourMd,
    })
    .from(t.entities)
    .where(where)
    .orderBy(asc(t.entities.title));
  if (!rows.length) return [];

  const links = await db
    .select({ entityId: t.entityMechanics.entityId, slug: t.mechanics.slug, title: t.mechanics.title })
    .from(t.entityMechanics)
    .innerJoin(t.mechanics, eq(t.mechanics.id, t.entityMechanics.mechanicId))
    .where(inArray(t.entityMechanics.entityId, rows.map((r) => r.id)))
    .orderBy(asc(t.mechanics.title));

  return rows.map(({ id, ...r }) => ({
    ...r,
    mechanics: links.filter((l) => l.entityId === id).map(({ slug, title }) => ({ slug, title })),
  }));
}

export async function getEntity(gameSlug: string, name: string) {
  const slug = `${gameSlug}/${name}`;
  const [row] = await db
    .select({ entity: t.entities, game: { slug: t.games.slug, title: t.games.title, cover: t.games.coverImageId, image: t.games.imageUrl } })
    .from(t.entities)
    .innerJoin(t.games, eq(t.games.id, t.entities.gameId))
    .where(eq(t.entities.slug, slug));
  if (!row) return null;
  const { entity, game } = row;

  const [mechanics, variantOf, variants] = await Promise.all([
    db
      .select({ slug: t.mechanics.slug, title: t.mechanics.title, category: t.mechanics.category, definitionMd: t.mechanics.definitionMd })
      .from(t.entityMechanics)
      .innerJoin(t.mechanics, eq(t.mechanics.id, t.entityMechanics.mechanicId))
      .where(eq(t.entityMechanics.entityId, entity.id))
      .orderBy(asc(t.mechanics.title)),
    entity.variantOfId
      ? db
          .select({ slug: t.entities.slug, title: t.entities.title })
          .from(t.entities)
          .where(eq(t.entities.id, entity.variantOfId))
          .then((r) => r[0] ?? null)
      : null,
    db
      .select({ slug: t.entities.slug, title: t.entities.title })
      .from(t.entities)
      .where(eq(t.entities.variantOfId, entity.id))
      .orderBy(asc(t.entities.title)),
  ]);

  return { entity, game, mechanics, variantOf, variants };
}

// ──────────────────────────────────────────────
// Landing page
// ──────────────────────────────────────────────

export async function getOverview(userId: number) {
  const [statusCounts, playing, recent, [{ mechanicCount }]] = await Promise.all([
    db
      .select({ status: t.libraryEntries.status, n: count() })
      .from(t.libraryEntries)
      .where(eq(t.libraryEntries.userId, userId))
      .groupBy(t.libraryEntries.status),
    db
      .select({ slug: t.games.slug, title: t.games.title, cover: t.games.coverImageId, image: t.games.imageUrl })
      .from(t.libraryEntries)
      .innerJoin(t.games, eq(t.games.id, t.libraryEntries.gameId))
      .where(and(eq(t.libraryEntries.userId, userId), eq(t.libraryEntries.status, "playing")))
      .orderBy(desc(t.libraryEntries.updatedAt))
      .limit(8),
    db
      .select({
        mechanicSlug: t.mechanics.slug,
        mechanicTitle: t.mechanics.title,
        gameSlug: t.games.slug,
        gameTitle: t.games.title,
        cover: t.games.coverImageId,
        image: t.games.imageUrl,
        updatedAt: t.gameMechanics.updatedAt,
      })
      .from(t.gameMechanics)
      .innerJoin(t.mechanics, eq(t.mechanics.id, t.gameMechanics.mechanicId))
      .innerJoin(t.games, eq(t.games.id, t.gameMechanics.gameId))
      // A bare [[Mechanic]] line in a game file links the two without writing anything.
      .where(isNotNull(t.gameMechanics.bodyMd))
      .orderBy(desc(t.gameMechanics.updatedAt))
      .limit(6),
    db.select({ mechanicCount: count() }).from(t.mechanics),
  ]);

  return { statusCounts, playing, recent, mechanicCount };
}

// ──────────────────────────────────────────────
// Wiki-link targets
// ──────────────────────────────────────────────

export interface LinkTarget {
  href: string;
  title: string;
  /** The target has a row but no page written yet (shown as a red link). */
  missing?: boolean;
}

export interface LinkSuggestion {
  /** What goes between the brackets. */
  name: string;
  title: string;
  kind: "game" | "mechanic" | "entity";
}

export interface LinkIndex {
  /** Resolve an Obsidian link target. Entities are named per game, so the current game wins. */
  resolve(target: string, gameSlug?: string): LinkTarget | null;
  /** Everything a page can link to, to suggest while writing. Enemies only for their own game. */
  suggestions(gameSlug?: string): LinkSuggestion[];
}

/** Cached per process; `invalidateLinkIndex()` runs after every sync. */
let linkIndex: Promise<LinkIndex> | null = null;

export function invalidateLinkIndex(): void {
  linkIndex = null;
}

export function getLinkIndex(): Promise<LinkIndex> {
  linkIndex ??= Promise.all([
    db.select({ slug: t.games.slug, title: t.games.title, formerNames: t.games.formerNames }).from(t.games),
    db
      .select({ slug: t.mechanics.slug, title: t.mechanics.title, formerNames: t.mechanics.formerNames, written: sql<boolean>`(${t.mechanics.sourceFile} is not null)` })
      .from(t.mechanics),
    db.select({ slug: t.entities.slug, title: t.entities.title }).from(t.entities),
  ])
    .then(([games, mechanics, entities]): LinkIndex => {
      const gameMap = new Map(games.flatMap((g) => [...g.formerNames, g.slug].map((name) => [name, g] as const)));
      const mechanicMap = new Map(mechanics.flatMap((m) => [...m.formerNames, m.slug].map((name) => [name, m] as const)));
      const entityMap = new Map<string, { slug: string; title: string }[]>();
      for (const e of entities) {
        const name = e.slug.slice(e.slug.indexOf("/") + 1);
        entityMap.set(name, [...(entityMap.get(name) ?? []), e]);
      }
      const lookup = (target: string, gameSlug?: string): LinkTarget | null => {
        const mechanic = mechanicMap.get(target);
        if (mechanic) return { href: `/mechanics/${encodeURIComponent(mechanic.slug)}`, title: mechanic.title, missing: !mechanic.written };
        const game = gameMap.get(target);
        if (game) return { href: `/games/${encodeURIComponent(game.slug)}`, title: game.title };
        const candidates = entityMap.get(target);
        if (candidates) {
          const e = candidates.find((c) => c.slug.startsWith(`${gameSlug}/`)) ?? candidates[0];
          return { href: `/games/${e.slug.split("/").map(encodeURIComponent).join("/")}`, title: e.title };
        }
        return null;
      };
      return {
        // Obsidian links use the file name, which may still have spaces ("[[Fast travel]]").
        resolve: (target, gameSlug) => lookup(target, gameSlug) ?? lookup(toSlug(target), gameSlug),
        suggestions: (gameSlug) => [
          ...mechanics.map((m) => ({ name: m.slug, title: m.title, kind: "mechanic" as const })),
          ...entities
            .filter((e) => gameSlug && e.slug.startsWith(`${gameSlug}/`))
            .map((e) => ({ name: e.slug.slice(e.slug.indexOf("/") + 1), title: e.title, kind: "entity" as const })),
          ...games.map((g) => ({ name: g.slug, title: g.title, kind: "game" as const })),
        ],
      };
    })
    .catch((err) => {
      linkIndex = null;
      throw err;
    });
  return linkIndex;
}

// ──────────────────────────────────────────────
// Search and random page
// ──────────────────────────────────────────────

export interface SearchHit {
  kind: "game" | "mechanic" | "entity";
  href: string;
  title: string;
  context: string | null;
  exact: boolean;
}

/** Title (and alias) search over games, mechanics and entities; exact matches first. */
export async function search(q: string, userId: number | null): Promise<SearchHit[]> {
  const needle = q.trim();
  if (!needle) return [];
  const like = `%${needle.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const lower = needle.toLowerCase();

  const [games, mechanics, entities] = await Promise.all([
    db
      .select({ slug: t.games.slug, title: t.games.title, status: t.libraryEntries.status, platform: t.libraryEntries.platform })
      .from(t.games)
      .leftJoin(
        t.libraryEntries,
        and(eq(t.libraryEntries.gameId, t.games.id), eq(t.libraryEntries.userId, userId ?? -1)),
      )
      .where(sql`${t.games.title} ilike ${like}`)
      .limit(30),
    db
      .select({ slug: t.mechanics.slug, title: t.mechanics.title, category: t.mechanics.category, aliases: t.mechanics.aliases })
      .from(t.mechanics)
      .where(sql`${t.mechanics.title} ilike ${like} or exists (select 1 from unnest(${t.mechanics.aliases}) a where a ilike ${like})`)
      .limit(30),
    db
      .select({ slug: t.entities.slug, title: t.entities.title, kind: t.entities.kind, gameTitle: t.games.title })
      .from(t.entities)
      .innerJoin(t.games, eq(t.games.id, t.entities.gameId))
      .where(sql`${t.entities.title} ilike ${like}`)
      .limit(30),
  ]);

  const hits: SearchHit[] = [
    ...mechanics.map((m) => ({
      kind: "mechanic" as const,
      href: `/mechanics/${m.slug}`,
      title: m.title,
      context: m.category,
      exact: m.title.toLowerCase() === lower || m.aliases.some((a) => a.toLowerCase() === lower),
    })),
    ...entities.map((e) => ({
      kind: "entity" as const,
      href: `/games/${e.slug}`,
      title: e.title,
      context: `${e.kind} in ${e.gameTitle}`,
      exact: e.title.toLowerCase() === lower,
    })),
    ...games.map((g) => ({
      kind: "game" as const,
      href: `/games/${g.slug}`,
      title: g.title,
      context: [g.status, g.platform].filter(Boolean).join(" · ") || null,
      exact: g.title.toLowerCase() === lower,
    })),
  ];
  return hits.sort((a, b) => Number(b.exact) - Number(a.exact));
}

/** A random page that has something written on it: a mechanic, an entity, or a game with notes. */
export async function randomPage(): Promise<string> {
  const result = await db.execute<{ href: string }>(sql`
    select href from (
      select '/mechanics/' || slug as href from ${t.mechanics} where source_file is not null
      union all
      select '/games/' || slug from ${t.entities}
      union all
      select distinct '/games/' || g.slug from ${t.games} g join ${t.gameMechanics} gm on gm.game_id = g.id where gm.body_md is not null
    ) pages order by random() limit 1`);
  return result.rows[0]?.href ?? "/";
}

export async function ping(): Promise<void> {
  await db.execute(sql`select 1`);
}
