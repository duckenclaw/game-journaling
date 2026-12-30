import type { Graph, GraphNode } from "../../app/lib/graph.js";
import type { Database } from "../db/index.js";
import * as t from "../db/schema.js";

/** Obsidian links in page text; the target without its heading or label. */
const WIKI_LINK = /\[\[([^\]|#]+)/g;

const path = (slug: string) => slug.split("/").map(encodeURIComponent).join("/");
const humanize = (slug: string) => slug.replace(/-/g, " ");

/**
 * Every page as a node, and every connection between two pages as one link: the fields in page
 * headers, and [[links]] in the text. `resolve` gives the address a link in the text leads to.
 */
export async function loadGraph(
  db: Database,
  resolve: (target: string, gameSlug?: string) => { href: string } | null,
): Promise<Graph> {
  const [games, mechanics, studios, publishers, designers, entities, usages, related, developed, published, publisherStudios, studioStudios, entityMechanics] =
    await Promise.all([
      db
        .select({ id: t.games.id, slug: t.games.slug, title: t.games.title, director: t.games.directorId, gameplay: t.games.gameplayMd, synopsis: t.games.synopsisMd })
        .from(t.games)
        .orderBy(t.games.slug),
      db
        .select({ id: t.mechanics.id, slug: t.mechanics.slug, title: t.mechanics.title, file: t.mechanics.sourceFile, definition: t.mechanics.definitionMd })
        .from(t.mechanics)
        .orderBy(t.mechanics.slug),
      db.select({ id: t.studios.id, slug: t.studios.slug, director: t.studios.directorId, overview: t.studios.overviewMd }).from(t.studios).orderBy(t.studios.slug),
      db.select({ id: t.publishers.id, slug: t.publishers.slug, overview: t.publishers.overviewMd }).from(t.publishers).orderBy(t.publishers.slug),
      db.select({ id: t.designers.id, slug: t.designers.slug, overview: t.designers.overviewMd }).from(t.designers).orderBy(t.designers.slug),
      db.select().from(t.entities).orderBy(t.entities.slug),
      db.select().from(t.gameMechanics),
      db.select().from(t.mechanicRelations),
      db.select().from(t.gameDevelopers),
      db.select().from(t.gamePublishers),
      db.select().from(t.publisherStudios),
      db.select().from(t.relatedStudios),
      db.select().from(t.entityMechanics),
    ]);

  const nodes: GraphNode[] = [];
  /** Adds a table's nodes and returns where each row ended up. */
  const add = <T extends { id: number }>(rows: T[], toNode: (row: T) => GraphNode) =>
    new Map(rows.map((row) => [row.id, nodes.push(toNode(row)) - 1]));

  const game = add(games, (g) => ({ id: `game:${g.slug}`, kind: "game", title: g.title, href: `/games/${path(g.slug)}` }));
  const mechanic = add(mechanics, (m) => ({
    id: `mechanic:${m.slug}`,
    kind: "mechanic",
    title: m.title,
    href: `/mechanics/${path(m.slug)}`,
    ...(m.file == null && { missing: true }),
  }));
  const studio = add(studios, (s) => ({ id: `studio:${s.slug}`, kind: "studio", title: humanize(s.slug), href: null }));
  const publisher = add(publishers, (p) => ({ id: `publisher:${p.slug}`, kind: "publisher", title: humanize(p.slug), href: null }));
  const designer = add(designers, (d) => ({ id: `designer:${d.slug}`, kind: "designer", title: humanize(d.slug), href: null }));
  const entity = add(entities, (e) => ({ id: `entity:${e.slug}`, kind: e.kind, title: e.title, href: `/games/${path(e.slug)}` }));

  const links = new Map<string, [number, number]>();
  const link = (a: number | undefined, b: number | undefined) => {
    if (a == null || b == null || a === b) return;
    const pair: [number, number] = a < b ? [a, b] : [b, a];
    links.set(pair.join(), pair);
  };

  for (const r of usages) link(game.get(r.gameId), mechanic.get(r.mechanicId));
  for (const r of related) link(mechanic.get(r.mechanicId), mechanic.get(r.relatedId));
  for (const r of developed) link(game.get(r.gameId), studio.get(r.studioId));
  for (const r of published) link(game.get(r.gameId), publisher.get(r.publisherId));
  for (const r of publisherStudios) link(publisher.get(r.publisherId), studio.get(r.studioId));
  for (const r of studioStudios) link(studio.get(r.studioId), studio.get(r.relatedStudioId));
  for (const r of entityMechanics) link(entity.get(r.entityId), mechanic.get(r.mechanicId));
  for (const g of games) if (g.director) link(game.get(g.id), designer.get(g.director));
  for (const s of studios) if (s.director) link(studio.get(s.id), designer.get(s.director));
  for (const e of entities) {
    link(entity.get(e.id), game.get(e.gameId));
    if (e.variantOfId) link(entity.get(e.id), entity.get(e.variantOfId));
  }

  // What the text links to.
  const byHref = new Map(nodes.flatMap((n, i) => (n.href ? [[n.href, i] as const] : [])));
  const gameSlug = new Map(games.map((g) => [g.id, g.slug]));
  const read = (from: number[], texts: (string | null)[], inGame?: string) => {
    for (const text of texts) {
      for (const [, target] of text?.matchAll(WIKI_LINK) ?? []) {
        const hit = resolve(target.trim(), inGame);
        if (hit) for (const node of from) link(node, byHref.get(hit.href));
      }
    }
  };
  for (const g of games) read([game.get(g.id)!], [g.gameplay, g.synopsis], g.slug);
  for (const m of mechanics) read([mechanic.get(m.id)!], [m.definition]);
  for (const s of studios) read([studio.get(s.id)!], [s.overview]);
  for (const p of publishers) read([publisher.get(p.id)!], [p.overview]);
  for (const d of designers) read([designer.get(d.id)!], [d.overview]);
  for (const e of entities) {
    read([entity.get(e.id)!], [e.descriptionMd, e.behaviourMd, e.counterplayMd, e.notesMd], gameSlug.get(e.gameId));
  }
  // A note on a mechanic in a game belongs to both pages.
  for (const u of usages) read([game.get(u.gameId)!, mechanic.get(u.mechanicId)!], [u.bodyMd], gameSlug.get(u.gameId));

  return { nodes, links: [...links.values()] };
}
