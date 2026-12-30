// The graph page's data and filters. No imports, so the server, the browser and the tests share it.

export const NODE_KINDS = ["game", "mechanic", "studio", "publisher", "designer", "enemy", "boss", "obstacle"] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export const NODE_KIND_LABELS: Record<NodeKind, { one: string; many: string }> = {
  game: { one: "Game", many: "Games" },
  mechanic: { one: "Mechanic", many: "Mechanics" },
  studio: { one: "Studio", many: "Studios" },
  publisher: { one: "Publisher", many: "Publishers" },
  designer: { one: "Designer", many: "Designers" },
  enemy: { one: "Enemy", many: "Enemies" },
  boss: { one: "Boss", many: "Bosses" },
  obstacle: { one: "Obstacle", many: "Obstacles" },
};

/** Kinds of one family share a colour, `--node-<family>` in graph.css. */
export const NODE_FAMILIES: Record<NodeKind, "game" | "mechanic" | "company" | "foe"> = {
  game: "game",
  mechanic: "mechanic",
  studio: "company",
  publisher: "company",
  designer: "company",
  enemy: "foe",
  boss: "foe",
  obstacle: "foe",
};

/** Outlines on a 24×24 grid, stroked: the same path is an SVG in the panels and a Path2D on the canvas. */
export const NODE_ICONS: Record<NodeKind, string> = {
  game: "M7 7h10a5 5 0 0 1 5 5v3a3 3 0 0 1-5.4 1.8L15 15H9l-1.6 1.8A3 3 0 0 1 2 15v-3a5 5 0 0 1 5-5zM7 10v3M5.5 11.5h3M16 11.5h.01M18.5 11.5h.01",
  mechanic:
    "M12 5.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM12 9.7a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6zM12 5.5V2.5M12 18.5v3M5.5 12h-3M18.5 12h3M7.4 7.4L5.3 5.3M16.6 16.6l2.1 2.1M7.4 16.6l-2.1 2.1M16.6 7.4l2.1-2.1",
  studio: "M3 4h18v12H3zM8 20h8M12 16v4M10 7.5L7.5 10l2.5 2.5M14 7.5l2.5 2.5-2.5 2.5",
  publisher: "M5 21V4h9v17M14 10h5v11M3 21h18M8 8h3M8 12h3M8 16h3",
  designer: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21a8 8 0 0 1 16 0",
  enemy: "M5 21V10a7 7 0 0 1 14 0v11l-2.3-2-2.4 2-2.3-2-2.3 2-2.4-2zM9.5 11h.01M14.5 11h.01",
  boss: "M5 19h14M5 15.5L3.5 7l5 3.5L12 4.5l3.5 6 5-3.5L19 15.5z",
  obstacle: "M2 20h20M3 20L7.5 7 12 20l4.5-13L21 20",
};

export interface GraphNode {
  /** "<table>:<slug>", e.g. "game:Neva" or "entity:Neva/Mask". */
  id: string;
  kind: NodeKind;
  title: string;
  /** The node's page; studios, publishers and designers have none. */
  href: string | null;
  /** Mentioned somewhere, but nobody has written the page: a red link. */
  missing?: boolean;
}

export interface Graph {
  nodes: GraphNode[];
  /** Pairs of indexes into `nodes`, each pair once. */
  links: [number, number][];
}

/** Who each node is linked to, by index. */
export function neighbours({ nodes, links }: Graph): number[][] {
  const near: number[][] = nodes.map(() => []);
  for (const [a, b] of links) {
    near[a].push(b);
    near[b].push(a);
  }
  return near;
}

export interface GraphFilters {
  hidden: NodeKind[];
  /** Pages with fewer links than this, among the kinds shown, are left out. */
  minLinks: number;
  /** Also show pages that nobody has written yet. */
  unwritten: boolean;
  /** Matches in titles, plus what they link to. */
  query: string;
  /** Only this many steps around the selected page; 0 shows everything. */
  depth: number;
}

export const DEFAULT_FILTERS: GraphFilters = { hidden: [], minLinks: 0, unwritten: true, query: "", depth: 0 };

export const matches = (title: string, query: string) => title.toLowerCase().includes(query.trim().toLowerCase());

/** Indexes of the nodes that pass the filters. `near` is `neighbours(graph)`. */
export function visibleNodes(graph: Graph, near: number[][], filters: GraphFilters, selected: number | null): Set<number> {
  const hidden = new Set(filters.hidden);
  let shown = new Set<number>();
  graph.nodes.forEach((n, i) => {
    if (!hidden.has(n.kind) && (filters.unwritten || !n.missing)) shown.add(i);
  });

  if (filters.minLinks > 0) {
    const allowed = shown;
    shown = new Set([...allowed].filter((i) => near[i].filter((j) => allowed.has(j)).length >= filters.minLinks));
  }

  if (filters.query.trim()) {
    const found = [...shown].filter((i) => matches(graph.nodes[i].title, filters.query));
    shown = within(shown, near, found, 1);
  }

  if (filters.depth > 0 && selected != null) shown = within(shown, near, [selected], filters.depth);
  return shown;
}

/** The part of `allowed` that is at most `depth` steps from the `from` nodes. */
function within(allowed: Set<number>, near: number[][], from: number[], depth: number): Set<number> {
  const reached = new Set(from);
  let edge = from;
  for (let step = 0; step < depth; step++) {
    edge = edge.flatMap((i) => near[i]).filter((j) => {
      if (reached.has(j) || !allowed.has(j)) return false;
      reached.add(j);
      return true;
    });
  }
  return reached;
}

export interface GraphForces {
  /** Pull of the middle on every node. */
  center: number;
  /** How hard nodes push each other away. */
  repel: number;
  /** Pull along links. */
  link: number;
  /** The length links try to have. */
  distance: number;
  /** How much nodes gather around the best connected one they link to, from 0 to 1. */
  group: number;
  /** How much bigger each link makes a node. */
  size: number;
}

export const DEFAULT_FORCES: GraphForces = { center: 0.08, repel: 120, link: 1, distance: 40, group: 0.7, size: 6 };

export const FORCE_CONTROLS: { key: keyof GraphForces; label: string; min: number; max: number; step: number }[] = [
  { key: "group", label: "Group around hubs", min: 0, max: 1, step: 0.05 },
  { key: "size", label: "Size by links", min: 0, max: 12, step: 0.5 },
  { key: "center", label: "Pull to the centre", min: 0, max: 0.4, step: 0.01 },
  { key: "repel", label: "Push apart", min: 0, max: 600, step: 10 },
  { key: "link", label: "Pull of links", min: 0, max: 2, step: 0.05 },
  { key: "distance", label: "Length of links", min: 10, max: 200, step: 5 },
];

/** Settings kept in the browser; anything missing or malformed falls back to the defaults. */
export function readSettings(json: string | null): { filters: GraphFilters; forces: GraphForces } {
  let saved: { filters?: Partial<GraphFilters>; forces?: Partial<GraphForces> } | null = null;
  try {
    saved = JSON.parse(json ?? "null");
  } catch {
    // Not ours, or cut short.
  }
  const { hidden, minLinks, unwritten } = saved?.filters ?? {};
  const forces = { ...DEFAULT_FORCES };
  for (const { key, min, max } of FORCE_CONTROLS) {
    const value = saved?.forces?.[key];
    if (typeof value === "number" && value >= min && value <= max) forces[key] = value;
  }
  return {
    // A search or a neighbourhood belongs to one visit, so those two aren't kept.
    filters: {
      ...DEFAULT_FILTERS,
      hidden: Array.isArray(hidden) ? NODE_KINDS.filter((k) => hidden.includes(k)) : [],
      minLinks: typeof minLinks === "number" && minLinks >= 0 && minLinks <= MAX_MIN_LINKS ? minLinks : 0,
      unwritten: unwritten !== false,
    },
    forces,
  };
}

export const MAX_MIN_LINKS = 10;
