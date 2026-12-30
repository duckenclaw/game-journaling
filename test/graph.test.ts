import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { DEFAULT_FILTERS, DEFAULT_FORCES, neighbours, readSettings, visibleNodes, type Graph, type GraphFilters } from "../app/lib/graph.js";
import { createPhysics, hubs } from "../app/lib/graph-physics.js";
import type { Database } from "../src/db/index.js";
import * as schema from "../src/db/schema.js";
import { loadGraph } from "../src/graph/load-graph.js";
import { syncAll } from "../src/sync/sync-engine.js";

test("the graph has every page once, and links from headers and from text", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-"));
  const write = (rel: string, content: string) => {
    const file = path.join(root, "lib", rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  write("games/Neva.md", '---\nclass: game\ntitle: Neva\ndeveloper: "[[Nomada-Studio]]"\n---\n# Mechanics\n- [[Dash]]\n- [[Air-Jump]]\n');
  write("mechanics/Dash.md", "---\nclass: mechanic\n---\n# Definition\nLike a [[Dodge|roll]], but see [[Nowhere]].\n\n# Games\n## [[Neva]]\nThrough enemies.\n");
  write("mechanics/Dodge.md", "---\nclass: mechanic\n---\n# Definition\nThe opposite of [[Dash]].\n");
  write("entities/Neva/Mask.md", '---\nclass: enemy\ngame: "[[Neva]]"\nmechanics: ["[[Dash]]"]\n---\n# Description\nDark.\n');

  const pg = drizzle({ client: new PGlite(), schema });
  await migrate(pg, { migrationsFolder: "drizzle" });
  const db = pg as unknown as Database;
  assert.deepEqual((await syncAll(db, "sen", root)).errors, []);

  const { nodes, links } = await loadGraph(db, (target) => (["Dash", "Dodge"].includes(target) ? { href: `/mechanics/${target}` } : null));
  assert.deepEqual(
    nodes.map((n) => `${n.id}${n.missing ? " missing" : ""}`),
    ["game:Neva", "mechanic:Air-Jump missing", "mechanic:Dash", "mechanic:Dodge", "studio:Nomada-Studio", "entity:Neva/Mask"],
  );
  assert.equal(nodes[5].kind, "enemy");
  assert.equal(nodes[5].href, "/games/Neva/Mask");
  assert.deepEqual(
    links.map(([a, b]) => `${nodes[a].title} - ${nodes[b].title}`).sort(),
    ["Dash - Dodge", "Dash - Mask", "Neva - Air-Jump", "Neva - Dash", "Neva - Mask", "Neva - Nomada Studio"],
  );
});

// A chain, Neva - Dash - Hades - Supergiant, and a mechanic nobody has written or linked.
const graph: Graph = {
  nodes: [
    { id: "game:Neva", kind: "game", title: "Neva", href: "/games/Neva" },
    { id: "mechanic:Dash", kind: "mechanic", title: "Dash", href: "/mechanics/Dash" },
    { id: "game:Hades", kind: "game", title: "Hades", href: "/games/Hades" },
    { id: "studio:Supergiant", kind: "studio", title: "Supergiant", href: null },
    { id: "mechanic:Parry", kind: "mechanic", title: "Parry", href: "/mechanics/Parry", missing: true },
  ],
  links: [[0, 1], [1, 2], [2, 3]],
};
const show = (filters: Partial<GraphFilters>, selected: number | null = null) =>
  [...visibleNodes(graph, neighbours(graph), { ...DEFAULT_FILTERS, ...filters }, selected)].sort();

test("filters narrow the graph", () => {
  assert.deepEqual(show({}), [0, 1, 2, 3, 4]);
  assert.deepEqual(show({ unwritten: false }), [0, 1, 2, 3]);
  assert.deepEqual(show({ hidden: ["mechanic"] }), [0, 2, 3]);
  assert.deepEqual(show({ minLinks: 2 }), [1, 2]);
  assert.deepEqual(show({ minLinks: 1, hidden: ["mechanic"] }), [2, 3], "links to hidden kinds don't count");
  assert.deepEqual(show({ query: " neV" }), [0, 1], "a match and what it links to");
  assert.deepEqual(show({ query: "nothing" }), []);
});

test("the neighbourhood follows the selected node, as far as asked", () => {
  assert.deepEqual(show({ depth: 1 }), [0, 1, 2, 3, 4], "nothing selected");
  assert.deepEqual(show({ depth: 1 }, 0), [0, 1]);
  assert.deepEqual(show({ depth: 2 }, 0), [0, 1, 2]);
  assert.deepEqual(show({ depth: 3, hidden: ["mechanic"] }, 0), [0], "it doesn't pass through hidden nodes");
});

test("saved settings survive, broken ones don't", () => {
  const defaults = { filters: DEFAULT_FILTERS, forces: DEFAULT_FORCES };
  for (const json of [null, "null", "{", '"x"', '{"filters":{"hidden":"game","minLinks":"3"},"forces":{"repel":-5}}']) {
    assert.deepEqual(readSettings(json), defaults, String(json));
  }
  const saved = readSettings(JSON.stringify({ filters: { hidden: ["studio", "gone"], minLinks: 2, unwritten: false, query: "x", depth: 2 }, forces: { repel: 300 } }));
  assert.deepEqual(saved.filters, { hidden: ["studio"], minLinks: 2, unwritten: false, query: "", depth: 0 });
  assert.deepEqual(saved.forces, { ...DEFAULT_FORCES, repel: 300 });
});

test("nodes gather around the best connected one they link to", () => {
  // Two hubs with six pages each, and one page that links to both.
  const pages = Array.from({ length: 14 }, (_, i) => ({ id: `game:${i}`, kind: "game" as const, title: `${i}`, href: null }));
  const links: [number, number][] = [2, 3, 4, 5, 6, 7].map((i) => [0, i]);
  links.push(...[8, 9, 10, 11, 12, 13].map((i): [number, number] => [1, i]), [1, 2]);
  const two: Graph = { nodes: pages, links };
  assert.deepEqual(hubs(neighbours(two)), [0, 1, 1, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual(hubs([[1, 2], [0, 2], [0, 1], []]), [0, 0, 0, 3], "equals share one hub, and a lone page is its own");

  const { bodies, simulation, setForces, show } = createPhysics(two);
  setForces(DEFAULT_FORCES);
  show(bodies, links);
  simulation.tick(300);
  assert.ok(bodies[0].radius > bodies[2].radius && bodies[2].radius > bodies[3].radius, "more links, bigger");
  const apart = (a: number, b: number) => Math.hypot(bodies[a].x - bodies[b].x, bodies[a].y - bodies[b].y);
  for (const i of [3, 4, 5, 6, 7]) assert.ok(apart(i, 0) < apart(i, 1), `${i} is nearer its own hub`);
  for (const i of [8, 9, 10, 11, 12, 13]) assert.ok(apart(i, 1) < apart(i, 0), `${i} is nearer its own hub`);
});
