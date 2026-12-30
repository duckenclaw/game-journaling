import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useFetcher, useSearchParams } from "react-router";
import type { Route } from "./+types/graph";
import { Cover } from "../components/Cover";
import {
  DEFAULT_FILTERS,
  DEFAULT_FORCES,
  FORCE_CONTROLS,
  matches,
  MAX_MIN_LINKS,
  neighbours,
  NODE_ICONS,
  NODE_KIND_LABELS,
  NODE_KINDS,
  readSettings,
  visibleNodes,
  type Graph,
  type GraphFilters,
  type NodeKind,
} from "../lib/graph";
import { getGraph } from "../lib/graph.server";
import type { GraphView } from "../lib/graph-view";
import type { loader as nodeLoader } from "./graph-node";
import "../styles/graph.css";

const SETTINGS_KEY = "graph-settings";
const RESULTS = 8;

export async function loader() {
  return getGraph();
}

export function meta() {
  return [
    { title: "Graph · duckenclaw wiki" },
    { name: "description", content: "Every game, mechanic, enemy, studio and publisher in the wiki, and how they connect." },
  ];
}

function KindIcon({ kind, missing }: { kind: NodeKind; missing?: boolean }) {
  return (
    <span className={`node-icon node-${kind}${missing ? " node-missing" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={NODE_ICONS[kind]} />
      </svg>
    </span>
  );
}

export default function GraphPage({ loaderData: graph }: Route.ComponentProps) {
  const near = useMemo(() => neighbours(graph), [graph]);
  const [params] = useSearchParams();
  const [selected, setSelected] = useState<number | null>(() => {
    const i = graph.nodes.findIndex((n) => n.id === params.get("node"));
    return i === -1 ? null : i;
  });
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [forces, setForces] = useState(DEFAULT_FORCES);
  const [ready, setReady] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<GraphView | null>(null);
  const controls = useRef<HTMLDetailsElement>(null);

  // Saved settings are only known in the browser, so the server renders the defaults.
  useEffect(() => {
    try {
      const saved = readSettings(localStorage.getItem(SETTINGS_KEY));
      setFilters(saved.filters);
      setForces(saved.forces);
    } catch {
      // Storage is blocked: the defaults will do.
    }
    if (controls.current && matchMedia("(max-width: 860px)").matches) controls.current.open = false;
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ filters, forces }));
    } catch {
      // As above.
    }
  }, [ready, filters, forces]);

  // The selected node only matters to the filters while they follow it.
  const around = filters.depth > 0 ? selected : null;
  const shown = useMemo(() => visibleNodes(graph, near, filters, around), [graph, near, filters, around]);

  const latest = useRef({ shown, forces, selected, query: filters.query });
  latest.current = { shown, forces, selected, query: filters.query };

  // The drawing code is browser-only, so it's loaded after the page.
  useEffect(() => {
    if (!ready) return;
    let gone = false;
    void import("../lib/graph-view").then(({ GraphView }) => {
      if (gone || !canvas.current) return;
      const v = new GraphView(canvas.current, graph, near, setSelected, () => {
        const panel = controls.current;
        return panel?.open && !matchMedia("(max-width: 860px)").matches ? panel.offsetLeft + panel.offsetWidth : 0;
      });
      view.current = v;
      const now = latest.current;
      v.select(now.selected);
      v.setQuery(now.query);
      v.setForces(now.forces);
      v.show(now.shown);
    });
    return () => {
      gone = true;
      view.current?.destroy();
      view.current = null;
    };
  }, [ready, graph, near]);

  useEffect(() => view.current?.setForces(forces), [forces]);
  useEffect(() => view.current?.show(shown), [shown]);
  useEffect(() => view.current?.setQuery(filters.query), [filters.query]);
  useEffect(() => {
    view.current?.select(selected);
    if (!ready) return;
    // Makes the address shareable without a navigation, which would load the graph again.
    const url = new URL(window.location.href);
    if (selected == null) url.searchParams.delete("node");
    else url.searchParams.set("node", graph.nodes[selected].id);
    window.history.replaceState(window.history.state, "", url);
  }, [ready, graph, selected]);

  const set = (change: Partial<GraphFilters>) => setFilters((f) => ({ ...f, ...change }));
  const go = (index: number) => {
    setSelected(index);
    view.current?.focus(index);
  };

  const counts = useMemo(() => {
    const n = Object.fromEntries(NODE_KINDS.map((k) => [k, 0])) as Record<NodeKind, number>;
    for (const node of graph.nodes) n[node.kind]++;
    return n;
  }, [graph]);
  const kinds = NODE_KINDS.filter((k) => counts[k]);
  const results = useMemo(() => {
    if (!filters.query.trim()) return [];
    return [...shown]
      .filter((i) => matches(graph.nodes[i].title, filters.query))
      .sort((a, b) => near[b].length - near[a].length)
      .slice(0, RESULTS);
  }, [graph, near, shown, filters.query]);

  return (
    <article className="graph-page">
      <header className="graph-head">
        <h1>Graph</h1>
        <p className="muted small" role="status">
          {shown.size === graph.nodes.length
            ? `${graph.nodes.length.toLocaleString("en-US")} nodes, ${graph.links.length.toLocaleString("en-US")} links`
            : `Showing ${shown.size.toLocaleString("en-US")} of ${graph.nodes.length.toLocaleString("en-US")} nodes`}
        </p>
      </header>

      <div className={selected == null ? "graph-body" : "graph-body graph-inspecting"}>
        <div className="graph-stage">
          <canvas ref={canvas} role="img" aria-label="Pages of the wiki, drawn as icons with lines between the ones that link to each other. Use the search field to reach them by keyboard." />
          <noscript>
            <p className="graph-empty">The graph needs JavaScript. The pages are also listed under All games and All mechanics.</p>
          </noscript>
          {ready && shown.size === 0 && <p className="graph-empty">Nothing matches these filters.</p>}

          <details ref={controls} className="graph-controls" open>
            <summary>Filters and forces</summary>
            <label className="graph-search">
              Find
              <input type="search" value={filters.query} onChange={(e) => set({ query: e.target.value })} placeholder="Title of a page" autoComplete="off" />
            </label>
            {results.length > 0 && (
              <ul className="graph-list">
                {results.map((i) => (
                  <li key={graph.nodes[i].id}>
                    <NodeButton graph={graph} index={i} onClick={go} />
                  </li>
                ))}
              </ul>
            )}

            <fieldset>
              <legend>Show</legend>
              {kinds.map((k) => (
                <label key={k} className="graph-check">
                  <input
                    type="checkbox"
                    checked={!filters.hidden.includes(k)}
                    onChange={(e) => set({ hidden: e.target.checked ? filters.hidden.filter((h) => h !== k) : [...filters.hidden, k] })}
                  />
                  <KindIcon kind={k} />
                  {NODE_KIND_LABELS[k].many}
                  <span className="muted">{counts[k]}</span>
                </label>
              ))}
              <label className="graph-check">
                <input type="checkbox" checked={filters.unwritten} onChange={(e) => set({ unwritten: e.target.checked })} />
                <KindIcon kind="mechanic" missing />
                Not written yet
                <span className="muted">{graph.nodes.filter((n) => n.missing).length}</span>
              </label>
              <Slider label="Fewest links" value={filters.minLinks} min={0} max={MAX_MIN_LINKS} step={1} onChange={(minLinks) => set({ minLinks })} />
              <label className="graph-select">
                Around the selected node
                <select value={filters.depth} onChange={(e) => set({ depth: Number(e.target.value) })}>
                  <option value={0}>Show everything</option>
                  <option value={1}>1 step</option>
                  <option value={2}>2 steps</option>
                  <option value={3}>3 steps</option>
                </select>
              </label>
              {filters.depth > 0 && selected == null && <p className="muted small graph-hint">Select a node to see what is around it.</p>}
            </fieldset>

            <fieldset>
              <legend>Forces</legend>
              {FORCE_CONTROLS.map(({ key, ...range }) => (
                <Slider key={key} {...range} value={forces[key]} onChange={(value) => setForces((f) => ({ ...f, [key]: value }))} />
              ))}
            </fieldset>
            <button
              type="button"
              className="button"
              onClick={() => {
                setFilters(DEFAULT_FILTERS);
                setForces(DEFAULT_FORCES);
              }}
            >
              Reset
            </button>
          </details>

          <div className="graph-zoom">
            <button type="button" className="button" aria-label="Zoom in" onClick={() => view.current?.zoomBy(1.4)}>
              +
            </button>
            <button type="button" className="button" aria-label="Zoom out" onClick={() => view.current?.zoomBy(1 / 1.4)}>
              −
            </button>
            <button type="button" className="button" onClick={() => view.current?.fit()}>
              Fit
            </button>
          </div>
        </div>

        {selected != null && (
          <Inspector graph={graph} near={near[selected]} index={selected} shown={shown.has(selected)} onSelect={go} onClose={() => setSelected(null)} />
        )}
      </div>
    </article>
  );
}

function Slider({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void }) {
  return (
    <label className="graph-slider">
      <span>{label}</span>
      <output>{value}</output>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function NodeButton({ graph, index, onClick }: { graph: Graph; index: number; onClick: (index: number) => void }) {
  const { kind, title, missing } = graph.nodes[index];
  return (
    <button type="button" className="graph-node" onClick={() => onClick(index)}>
      <KindIcon kind={kind} missing={missing} />
      <span>
        {title}
        <span className="visually-hidden"> ({NODE_KIND_LABELS[kind].one})</span>
      </span>
    </button>
  );
}

function Inspector({ graph, near, index, shown, onSelect, onClose }: {
  graph: Graph;
  near: number[];
  index: number;
  shown: boolean;
  onSelect: (index: number) => void;
  onClose: () => void;
}) {
  const node = graph.nodes[index];
  const { load, data } = useFetcher<typeof nodeLoader>();
  useEffect(() => {
    void load(`/graph/node?id=${encodeURIComponent(node.id)}`);
  }, [load, node.id]);
  const details = data?.id === node.id ? data : null; // not the previous node's, while loading

  const groups = NODE_KINDS.map((kind) => ({
    kind,
    items: near.filter((i) => graph.nodes[i].kind === kind).sort((a, b) => graph.nodes[a].title.localeCompare(graph.nodes[b].title, "en")),
  })).filter((g) => g.items.length);

  return (
    <aside className="graph-inspector" aria-label={`About ${node.title}`}>
      <div className="inspector-head">
        <KindIcon kind={node.kind} missing={node.missing} />
        <div>
          <h2>{node.title}</h2>
          <p className="muted small">
            {NODE_KIND_LABELS[node.kind].one}
            {node.missing && ", not written yet"}
          </p>
        </div>
        <button type="button" className="button" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>

      {!shown && <p className="muted small">The filters hide this node in the graph.</p>}
      {(details?.cover?.id || details?.cover?.src) && <Cover id={details.cover.id} src={details.cover.src} title={node.title} />}
      {details?.text && <p>{details.text}</p>}
      {details && details.facts.length > 0 && (
        <dl>
          {details.facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {node.href && (
        <p>
          <Link to={node.href} className={node.missing ? "new" : undefined}>
            Open the page
          </Link>
        </p>
      )}

      {groups.map(({ kind, items }) => (
        <section key={kind}>
          <h3>
            {NODE_KIND_LABELS[kind].many} <span className="muted">({items.length})</span>
          </h3>
          <ul className="graph-list">
            {items.map((i) => (
              <li key={graph.nodes[i].id}>
                <NodeButton graph={graph} index={i} onClick={onSelect} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!groups.length && <p className="muted small">Nothing links here yet.</p>}
    </aside>
  );
}
