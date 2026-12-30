import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type ForceLink,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { matches, NODE_FAMILIES, NODE_ICONS, NODE_KINDS, type Graph, type GraphForces, type NodeKind } from "./graph";

// Draws the graph on a canvas and moves it. React decides what is shown and selected; this class
// holds everything that changes on every frame: positions, zoom and the pointer.

interface Body extends SimulationNodeDatum {
  /** Place in the graph's nodes. Not d3's own `index`, which counts only the nodes shown. */
  id: number;
  radius: number;
  x: number;
  y: number;
}

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 6;
/** A press that moves less than this many pixels is a click. */
const CLICK_SLOP = 5;
/** Icons are drawn once at this size, then scaled. */
const SPRITE = 96;
/** Nodes never look smaller than this many pixels, so their icons survive zooming out. */
const MIN_RADIUS = 5.5;

export class GraphView {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly bodies: Body[];
  private readonly near: Set<number>[];
  private readonly simulation = forceSimulation<Body>();
  private readonly links: ForceLink<Body, SimulationLinkDatum<Body>> = forceLink<Body, SimulationLinkDatum<Body>>();
  private readonly cleanup = new AbortController();
  private readonly resizer: ResizeObserver;
  private readonly calm = matchMedia("(prefers-reduced-motion: reduce)");

  private shown: Body[] = [];
  private shownSet = new Set<number>();
  private shownLinks: [number, number][] = [];
  private selected: number | null = null;
  private hovered: number | null = null;
  private query = "";

  private zoom = 1;
  private x = 0;
  private y = 0;
  private width = 0;
  private height = 0;
  /** Keep everything in view until the reader moves the view themselves. */
  private following = true;
  private frame = 0;
  private sprites = new Map<string, HTMLCanvasElement>();
  private colors = { text: "", surface: "", line: "", accent: "", font: "" };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly graph: Graph,
    near: number[][],
    private readonly onSelect: (index: number | null) => void,
    /** Pixels on the left that the settings cover. */
    private readonly covered: () => number,
  ) {
    this.ctx = canvas.getContext("2d")!;
    this.near = near.map((n) => new Set(n));
    // A spiral, as d3 would place them; set here because hidden nodes need a place too.
    this.bodies = graph.nodes.map((_, id) => {
      const distance = 12 * Math.sqrt(id + 0.5);
      const angle = id * Math.PI * (3 - Math.sqrt(5));
      return { id, radius: Math.min(26, 5 + 1.8 * Math.sqrt(near[id].length)), x: distance * Math.cos(angle), y: distance * Math.sin(angle) };
    });

    this.simulation
      .force("collide", forceCollide<Body>((b) => b.radius + 2))
      .force("link", this.links)
      .on("tick", () => {
        if (this.following) this.fitNow();
        this.draw();
      })
      .stop();

    this.readColors();
    const { signal } = this.cleanup;
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => this.readColors(), { signal });
    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(canvas);
    this.listen(signal);
  }

  destroy() {
    this.cleanup.abort();
    this.resizer.disconnect();
    this.simulation.stop();
    cancelAnimationFrame(this.frame);
  }

  // ── What React sets ──

  show(shown: Set<number>) {
    this.shownSet = shown;
    this.shown = this.bodies.filter((b) => shown.has(b.id));
    this.shownLinks = this.graph.links.filter(([a, b]) => shown.has(a) && shown.has(b));
    if (this.hovered != null && !shown.has(this.hovered)) this.hovered = null;
    this.simulation.nodes(this.shown);
    this.links.links(this.shownLinks.map(([a, b]) => ({ source: this.bodies[a], target: this.bodies[b] })));
    this.following = true;
    this.run(0.6);
  }

  setForces({ center, repel, link, distance }: GraphForces) {
    const degree = (end: Body | string | number) => this.near[(end as Body).id].size;
    this.simulation
      .force("x", forceX<Body>().strength(center))
      .force("y", forceY<Body>().strength(center))
      .force("charge", forceManyBody<Body>().strength(-repel).distanceMax(900));
    // Links of a busy node pull less each, or a publisher with 40 games would fold into a point.
    this.links
      .distance((l) => distance + (l.source as Body).radius + (l.target as Body).radius)
      .strength((l) => Math.min(1, link / Math.min(degree(l.source), degree(l.target))));
    this.run(0.6);
  }

  select(index: number | null) {
    this.selected = index;
    this.draw();
  }

  setQuery(query: string) {
    this.query = query.trim();
    this.draw();
  }

  /** Bring a node to the middle, close enough to read. */
  focus(index: number) {
    if (!this.shownSet.has(index)) return;
    this.following = false;
    this.zoom = Math.max(this.zoom, 1.2);
    this.x = (this.covered() + this.width) / 2 - this.bodies[index].x * this.zoom;
    this.y = this.height / 2 - this.bodies[index].y * this.zoom;
    this.draw();
  }

  fit() {
    this.following = true;
    this.fitNow();
    this.draw();
  }

  zoomBy(factor: number, x = this.width / 2, y = this.height / 2) {
    this.following = false;
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.zoom * factor));
    this.x = x - ((x - this.x) * zoom) / this.zoom;
    this.y = y - ((y - this.y) * zoom) / this.zoom;
    this.zoom = zoom;
    this.draw();
  }

  // ── Movement ──

  private run(alpha: number) {
    this.simulation.alpha(Math.max(alpha, this.simulation.alpha()));
    if (!this.calm.matches) {
      this.simulation.restart();
      return;
    }
    // Less motion asked for: work it out first, then show the result.
    this.simulation.stop().tick(200).alpha(0);
    if (this.following) this.fitNow();
    this.draw();
  }

  private fitNow() {
    if (!this.shown.length || !this.width) return;
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const b of this.shown) {
      left = Math.min(left, b.x - b.radius);
      right = Math.max(right, b.x + b.radius);
      top = Math.min(top, b.y - b.radius);
      bottom = Math.max(bottom, b.y + b.radius);
    }
    const margin = 24;
    const covered = this.covered();
    this.zoom = Math.min(1.6, Math.max(MIN_ZOOM, Math.min((this.width - covered - 2 * margin) / (right - left), (this.height - 2 * margin) / (bottom - top))));
    this.x = (covered + this.width) / 2 - ((left + right) / 2) * this.zoom;
    this.y = this.height / 2 - ((top + bottom) / 2) * this.zoom;
  }

  private resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const scale = window.devicePixelRatio || 1;
    // Keep the same point in the middle when the side panel opens.
    this.x += (width - this.width) / 2;
    this.y += (height - this.height) / 2;
    [this.width, this.height] = [width, height];
    this.canvas.width = Math.round(width * scale);
    this.canvas.height = Math.round(height * scale);
    if (this.following) this.fitNow();
    this.paint(); // resizing cleared the canvas, so don't wait for the next frame
  }

  // ── Pointer ──

  private listen(signal: AbortSignal) {
    const { canvas } = this;
    const pointers = new Map<number, { x: number; y: number }>();
    let grabbed: Body | null = null;
    let travelled = 0;
    const at = (e: PointerEvent | WheelEvent) => {
      const box = canvas.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    };
    const release = () => {
      if (!grabbed) return;
      grabbed.fx = grabbed.fy = null;
      grabbed = null;
      this.simulation.alphaTarget(0);
    };

    canvas.addEventListener(
      "pointerdown",
      (e) => {
        if (e.button !== 0) return;
        canvas.setPointerCapture(e.pointerId);
        const p = at(e);
        if (!pointers.size) travelled = 0;
        pointers.set(e.pointerId, p);
        release();
        if (pointers.size === 1) grabbed = this.bodyAt(p.x, p.y, e.pointerType === "touch" ? 12 : 4);
      },
      { signal },
    );

    canvas.addEventListener(
      "pointermove",
      (e) => {
        const p = at(e);
        const before = pointers.get(e.pointerId);
        if (!before) {
          if (e.pointerType !== "touch") this.hover(this.bodyAt(p.x, p.y, 4));
          return;
        }
        travelled += Math.hypot(p.x - before.x, p.y - before.y);
        const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1];
        pointers.set(e.pointerId, p);

        if (other) {
          // Two fingers: zoom around the middle between them, and move with it.
          const spread = Math.hypot(before.x - other.x, before.y - other.y) || 1;
          this.x += (p.x - before.x) / 2;
          this.y += (p.y - before.y) / 2;
          this.zoomBy(Math.hypot(p.x - other.x, p.y - other.y) / spread, (p.x + other.x) / 2, (p.y + other.y) / 2);
        } else if (travelled < CLICK_SLOP) {
          return;
        } else if (grabbed) {
          this.following = false;
          grabbed.fx = (p.x - this.x) / this.zoom;
          grabbed.fy = (p.y - this.y) / this.zoom;
          if (this.calm.matches) {
            [grabbed.x, grabbed.y] = [grabbed.fx, grabbed.fy];
            this.draw();
          } else if (this.simulation.alphaTarget() === 0) {
            this.simulation.alphaTarget(0.2).restart();
          }
        } else {
          this.following = false;
          this.x += p.x - before.x;
          this.y += p.y - before.y;
          this.draw();
        }
      },
      { signal },
    );

    const up = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      const target = grabbed;
      release();
      if (e.type === "pointerup" && !pointers.size && travelled < CLICK_SLOP) this.onSelect(target?.id ?? null);
    };
    canvas.addEventListener("pointerup", up, { signal });
    canvas.addEventListener("pointercancel", up, { signal });
    canvas.addEventListener("pointerleave", () => this.hover(null), { signal });

    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const p = at(e);
        const pixels = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY;
        // Trackpad pinches arrive as small ctrl+wheel steps.
        this.zoomBy(Math.exp(-Math.max(-100, Math.min(100, pixels)) * (e.ctrlKey ? 0.01 : 0.002)), p.x, p.y);
      },
      { signal, passive: false },
    );
  }

  /** A node's radius as drawn, in graph units. */
  private size(b: Body) {
    return Math.max(b.radius, MIN_RADIUS / this.zoom);
  }

  private bodyAt(x: number, y: number, slack: number): Body | null {
    const gx = (x - this.x) / this.zoom;
    const gy = (y - this.y) / this.zoom;
    let best: Body | null = null;
    let bestGap = slack / this.zoom;
    for (const b of this.shown) {
      const gap = Math.hypot(b.x - gx, b.y - gy) - this.size(b);
      if (gap <= bestGap) [best, bestGap] = [b, gap];
    }
    return best;
  }

  private hover(body: Body | null) {
    const index = body?.id ?? null;
    if (index === this.hovered) return;
    this.hovered = index;
    this.canvas.style.cursor = body ? "pointer" : "";
    this.draw();
  }

  // ── Drawing ──

  private readColors() {
    const css = getComputedStyle(this.canvas);
    const value = (name: string) => css.getPropertyValue(name).trim();
    this.colors = {
      text: value("--text"),
      surface: value("--surface"),
      line: value("--border"),
      accent: value("--green"),
      font: css.fontFamily,
    };
    this.sprites.clear();
    for (const kind of NODE_KINDS) {
      const color = value(`--node-${NODE_FAMILIES[kind]}`);
      this.sprites.set(kind, sprite(kind, color, value(`--node-${NODE_FAMILIES[kind]}-ink`), color));
      this.sprites.set(`${kind} missing`, sprite(kind, this.colors.surface, color, color));
    }
    this.draw();
  }

  private draw() {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.paint());
  }

  private paint() {
    const { ctx, bodies, zoom, colors } = this;
    const scale = this.canvas.width / (this.width || 1);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.setTransform(scale * zoom, 0, 0, scale * zoom, scale * this.x, scale * this.y);

    // The node under the pointer, else the selected one, stands out with what it links to.
    const picked = this.hovered ?? this.selected;
    const active = picked != null && this.shownSet.has(picked) ? picked : null;
    const found = this.query ? new Set(this.shown.filter((b) => matches(this.graph.nodes[b.id].title, this.query)).map((b) => b.id)) : null;
    const bright = (i: number) => (active != null ? i === active || this.near[active].has(i) : !found || found.has(i));

    const lines = (links: [number, number][], color: string, alpha: number, width: number) => {
      ctx.beginPath();
      for (const [a, b] of links) {
        ctx.moveTo(bodies[a].x, bodies[a].y);
        ctx.lineTo(bodies[b].x, bodies[b].y);
      }
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = width / zoom;
      ctx.stroke();
    };
    lines(this.shownLinks, colors.line, active != null ? 0.2 : 0.55, 1);
    if (active != null) lines(this.shownLinks.filter((l) => l.includes(active)), colors.accent, 1, 1.5);

    ctx.imageSmoothingQuality = "high";
    const [left, top] = [-this.x / zoom, -this.y / zoom];
    const [right, bottom] = [left + this.width / zoom, top + this.height / zoom];
    const inView = this.shown.filter((b) => b.x + b.radius > left && b.x - b.radius < right && b.y + b.radius > top && b.y - b.radius < bottom);
    for (const b of inView) {
      const node = this.graph.nodes[b.id];
      ctx.globalAlpha = bright(b.id) ? 1 : 0.18;
      const size = this.size(b);
      ctx.drawImage(this.sprites.get(node.missing ? `${node.kind} missing` : node.kind)!, b.x - size, b.y - size, 2 * size, 2 * size);
    }
    ctx.globalAlpha = 1;
    if (this.selected != null && this.shownSet.has(this.selected)) {
      const b = bodies[this.selected];
      ctx.beginPath();
      ctx.arc(b.x, b.y, this.size(b) + 3 / zoom, 0, 2 * Math.PI);
      ctx.strokeStyle = colors.text;
      ctx.lineWidth = 2 / zoom;
      ctx.stroke();
    }

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    this.paintLabels(inView, active, found, bright);
  }

  /** Titles under the nodes, biggest first, leaving out the ones that would overlap. */
  private paintLabels(inView: Body[], active: number | null, found: Set<number> | null, bright: (i: number) => boolean) {
    const { ctx, zoom, colors } = this;
    const wanted = (b: Body) => b.id === active || b.id === this.selected || (bright(b.id) && (active != null || !!found || b.radius * zoom > 11));
    const rank = (b: Body) => (b.id === active ? 2000 : b.id === this.selected ? 1000 : 0) + b.radius;
    ctx.font = `12px ${colors.font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = colors.surface;
    ctx.fillStyle = colors.text;

    const taken: [number, number, number, number][] = [];
    for (const b of inView.filter(wanted).sort((a, c) => rank(c) - rank(a)).slice(0, 250)) {
      const title = this.graph.nodes[b.id].title;
      const text = title.length > 34 ? `${title.slice(0, 33)}…` : title;
      const half = ctx.measureText(text).width / 2 + 2;
      const x = b.x * zoom + this.x;
      const y = (b.y + this.size(b)) * zoom + this.y + 4;
      if (taken.some(([l, t, r, u]) => x - half < r && x + half > l && y < u && y + 14 > t)) continue;
      taken.push([x - half, y, x + half, y + 14]);
      ctx.strokeText(text, x, y);
      ctx.fillText(text, x, y);
    }
  }
}

/** A disc with the kind's icon, drawn once and reused for every node. */
function sprite(kind: NodeKind, fill: string, ink: string, ring: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SPRITE;
  const ctx = canvas.getContext("2d")!;
  ctx.beginPath();
  ctx.arc(SPRITE / 2, SPRITE / 2, SPRITE / 2 - 4, 0, 2 * Math.PI);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = ring;
  ctx.lineWidth = 6;
  ctx.stroke();

  const size = SPRITE * 0.62;
  ctx.translate((SPRITE - size) / 2, (SPRITE - size) / 2);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.stroke(new Path2D(NODE_ICONS[kind]));
  return canvas;
}
