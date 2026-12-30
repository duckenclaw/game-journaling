import { eq } from "drizzle-orm";
import { db } from "../../src/db/index.js";
import * as t from "../../src/db/schema.js";
import { loadGraph } from "../../src/graph/load-graph.js";
import { getLinkIndex, type LinkIndex } from "./db.server";
import { categoryLabel, formatDay } from "./format";
import type { Graph } from "./graph";
import { plainExcerpt } from "./markdown.server";

/** Kept as long as the link index it was built with, which is dropped after every sync. */
let cached: { links: Promise<LinkIndex>; graph: Promise<Graph> } | null = null;

export function getGraph(): Promise<Graph> {
  const links = getLinkIndex();
  if (cached?.links !== links) {
    const graph = links.then((index) => loadGraph(db, index.resolve));
    const entry = { links, graph };
    cached = entry;
    graph.catch(() => {
      if (cached === entry) cached = null;
    });
  }
  return cached.graph;
}

export interface NodeDetails {
  id: string;
  text: string;
  cover: { id: string | null; src: string | null } | null;
  facts: [label: string, value: string][];
}

/** What the side panel shows about a node besides its links. Null when there is no such node. */
export async function getNodeDetails(id: string): Promise<NodeDetails | null> {
  const [, table, slug] = id.match(/^([a-z]+):(.+)$/) ?? [];
  const details = (text: string | null, facts: [string, string | null | undefined][] = [], cover: NodeDetails["cover"] = null) => ({
    id,
    text: plainExcerpt(text, 600),
    cover,
    facts: facts.filter((f): f is [string, string] => !!f[1]),
  });

  switch (table) {
    case "game": {
      const [g] = await db.select().from(t.games).where(eq(t.games.slug, slug));
      if (!g) return null;
      const release = g.releaseHuman || (g.release && /^\d{4}-\d\d-\d\d$/.test(g.release) ? formatDay(g.release) : g.release);
      return details(
        g.synopsisMd || g.gameplayMd,
        [["Released", release], ["Genre", g.genres.join(", ")], ["Engine", g.engine]],
        { id: g.coverImageId, src: g.imageUrl },
      );
    }
    case "mechanic": {
      const [m] = await db.select().from(t.mechanics).where(eq(t.mechanics.slug, slug));
      return m
        ? details(m.definitionMd, [["Category", categoryLabel(m.category)], ["Also called", m.aliases.join(", ")], ["Tags", m.tags.join(", ")]])
        : null;
    }
    case "entity": {
      const [e] = await db.select().from(t.entities).where(eq(t.entities.slug, slug));
      return e ? details(e.descriptionMd || e.behaviourMd) : null;
    }
    case "studio":
    case "publisher":
    case "designer": {
      const source = { studio: t.studios, publisher: t.publishers, designer: t.designers }[table];
      const [row] = await db.select({ overview: source.overviewMd }).from(source).where(eq(source.slug, slug));
      return row ? details(row.overview) : null;
    }
    default:
      return null;
  }
}
