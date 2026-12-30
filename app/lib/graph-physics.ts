import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";
import { neighbours, type Graph, type GraphForces } from "./graph";

// How the nodes move. The more links a node has, the bigger it is and the more room it makes for
// itself, and every node is drawn to the best connected page it links to. That gathers the graph
// around its hubs: a mechanic with its games, a publisher with its studios.

export interface Body extends SimulationNodeDatum {
  /** Place in the graph's nodes. Not d3's own `index`, which counts only the nodes shown. */
  id: number;
  radius: number;
  x: number;
  y: number;
}

interface Spring extends SimulationLinkDatum<Body> {
  source: Body;
  target: Body;
  /** Between a node and its hub, between two nodes of the same hub, or from one group to another. */
  kind: "hub" | "inside" | "across";
}

/** The radius of a node with one link, or none. */
export const SMALLEST = 6;

/** For each node, the one it gathers around: the best connected among its neighbours and itself, the first when equal. */
export function hubs(near: number[][]): number[] {
  return near.map((others, i) =>
    others.reduce((hub, j) => (near[j].length > near[hub].length || (near[j].length === near[hub].length && j < hub) ? j : hub), i),
  );
}

export function createPhysics(graph: Graph) {
  const degree = neighbours(graph).map((n) => n.length);
  // A spiral, as d3 would place them; set here because hidden nodes need a place too.
  const bodies: Body[] = graph.nodes.map((_, id) => {
    const distance = 12 * Math.sqrt(id + 0.5);
    const angle = id * Math.PI * (3 - Math.sqrt(5));
    return { id, radius: SMALLEST, x: distance * Math.cos(angle), y: distance * Math.sin(angle) };
  });

  const springs = forceLink<Body, Spring>();
  const simulation = forceSimulation<Body>().force("link", springs).stop();

  return {
    bodies,
    simulation,

    show(shown: Body[], links: [number, number][]) {
      // Hubs among what is shown, so hiding publishers leaves games to gather around something else.
      const hub = hubs(neighbours({ nodes: graph.nodes, links }));
      const kind = (a: number, b: number) => (hub[a] === b || hub[b] === a ? "hub" : hub[a] === hub[b] ? "inside" : "across");
      simulation.nodes(shown);
      springs.links(links.map(([a, b]) => ({ source: bodies[a], target: bodies[b], kind: kind(a, b) })));
    },

    setForces({ center, repel, link, distance, group, size }: GraphForces) {
      for (const b of bodies) b.radius = SMALLEST + size * (Math.sqrt(Math.max(1, degree[b.id])) - 1);
      simulation
        .force("collide", forceCollide<Body>((b) => b.radius + 2))
        .force("x", forceX<Body>().strength(center))
        .force("y", forceY<Body>().strength(center))
        .force("charge", forceManyBody<Body>().strength((b) => -repel * (1 + group * (Math.sqrt(Math.max(1, degree[b.id])) - 1))));
      springs
        .distance((l) => l.source.radius + l.target.radius + distance * (l.kind === "across" ? 1 + 2 * group : 1))
        .strength((l) => {
          // Links between busy nodes pull less, or everything would fold into one ball.
          const base = Math.min(1, link / Math.min(degree[l.source.id], degree[l.target.id]));
          if (l.kind === "hub") return base + (Math.min(1, link) - base) * group * 0.8;
          return l.kind === "inside" ? base : base * (1 - 0.8 * group);
        });
    },
  };
}
