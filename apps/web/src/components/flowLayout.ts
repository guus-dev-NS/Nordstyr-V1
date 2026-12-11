// Plaatsing van het schema met elkjs (layered, van boven naar beneden zodat het op mobiel past).
// Dit bestand wordt pas geladen als iemand "Toon schema" opent; elkjs rekent in een Web Worker,
// en zonder Worker (tests, oude browser) in dezelfde thread.
import type { ELK, ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import type { GEdge, GNode, Graph } from "./flowGraph";

export const SIZE = { task: [168, 56], decision: [176, 76], start: [96, 32], end: [128, 32], fork: [120, 6], join: [120, 6], stub: [150, 40] } as const;
export type Placed = { nodes: (GNode & { x: number; y: number; w: number; h: number; lines: string[] })[];
  edges: (GEdge & { points: [number, number][]; lx?: number; ly?: number })[]; width: number; height: number };

/** Tekst in regels van hooguit `max` tekens, maximaal drie regels (rest met …). */
export function wrap(text: string, max: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (cur && (cur + " " + w).length > max) { lines.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) lines.push(cur);
  if (lines.length > 3) { lines.length = 3; lines[2] = lines[2].slice(0, max - 1) + "…"; }
  return lines.map((l) => (l.length > max ? l.slice(0, max - 1) + "…" : l));
}
const chars = (k: GNode["kind"]) => (k === "decision" ? 14 : k === "stub" ? 18 : 19);

let elk: Promise<ELK> | null = null;
async function engine(): Promise<ELK> {
  if (typeof Worker !== "undefined") {
    const [{ default: Api }, { default: workerUrl }] = await Promise.all([import("elkjs/lib/elk-api.js"), import("elkjs/lib/elk-worker.min.js?url")]);
    return new Api({ workerUrl });
  }
  const { default: Bundled } = await import("elkjs/lib/elk.bundled.js");
  return new Bundled();
}

type Pt = [number, number];
type Box = { x: number; y: number; w: number; h: number };
const mid = (b: Box, side: "t" | "r" | "b" | "l"): Pt => side === "t" ? [b.x + b.w / 2, b.y] : side === "b" ? [b.x + b.w / 2, b.y + b.h] : side === "l" ? [b.x, b.y + b.h / 2] : [b.x + b.w, b.y + b.h / 2];
/** Het punt waar een lijn van het midden van `b` naar `to` de rand van het blok raakt. */
function clip(b: Box, to: Pt): Pt {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = to[0] - cx, dy = to[1] - cy;
  if (!dx && !dy) return [cx, cy];
  const t = Math.min(dx ? (b.w / 2) / Math.abs(dx) : Infinity, dy ? (b.h / 2) / Math.abs(dy) : Infinity);
  return [cx + dx * t, cy + dy * t];
}

/** Zet opgeslagen uiterlijk over de elkjs-plaatsing: eigen blokposities, tekst op pijlen, vaste kanten en één knik.
 * Een pijl waarvan een blok vrij staat of die een knik/kant heeft, wordt rechtstreeks getekend (elkjs kent die plek niet);
 * de overige pijlen houden hun elkjs-route. Knikken staan in dezelfde coördinaten als de editor. */
export function applyLook(p: Placed, own: Map<string, { x: number; y: number }>): Placed {
  const nodes = p.nodes.map((n) => { const o = own.get(n.id); return o ? { ...n, x: o.x, y: o.y } : n; });
  const box = new Map(nodes.map((n) => [n.id, n as Box]));
  const edges = p.edges.map((e) => {
    const look = e.look ?? null, a = box.get(e.from), b = box.get(e.to);
    const text = e.branch ? e.label : look?.label || e.label;
    const bend: Pt | null = look?.bx != null && look.by != null ? [look.bx, look.by] : null;
    const moved = own.has(e.from) || own.has(e.to);
    if (!a || !b || !(moved || bend || look?.from || look?.to)) {
      return { ...e, label: text, lx: text && e.lx === undefined ? (e.points[0]?.[0] ?? 0) : e.lx, ly: text && e.ly === undefined ? (e.points[0]?.[1] ?? 0) : e.ly };
    }
    const cb: Pt = [b.x + b.w / 2, b.y + b.h / 2], ca: Pt = [a.x + a.w / 2, a.y + a.h / 2];
    const start = look?.from ? mid(a, look.from) : clip(a, bend ?? cb);
    const stop = look?.to ? mid(b, look.to) : clip(b, bend ?? ca);
    const points: Pt[] = bend ? [start, bend, stop] : [start, stop];
    const at = bend ?? [(start[0] + stop[0]) / 2, (start[1] + stop[1]) / 2];
    return { ...e, label: text, points, lx: at[0], ly: at[1] - 4 };
  });
  // Doek groter maken als iets buiten de oude maat valt of negatief staat; alles opschuiven zodat niets wordt afgesneden.
  const xs = [...nodes.flatMap((n) => [n.x, n.x + n.w]), ...edges.flatMap((e) => e.points.map((q) => q[0]))];
  const ys = [...nodes.flatMap((n) => [n.y, n.y + n.h]), ...edges.flatMap((e) => e.points.map((q) => q[1]))];
  const pad = 8, ox = Math.min(0, ...xs) - pad, oy = Math.min(0, ...ys) - pad;
  const sx = ox < -pad ? -ox - pad : 0, sy = oy < -pad ? -oy - pad : 0;
  const w = Math.max(p.width, Math.ceil(Math.max(...xs) + pad + sx)), h = Math.max(p.height, Math.ceil(Math.max(...ys) + pad + sy));
  if (!sx && !sy) return { ...p, nodes, edges, width: w, height: h };
  return { width: w, height: h,
    nodes: nodes.map((n) => ({ ...n, x: n.x + sx, y: n.y + sy })),
    edges: edges.map((e) => ({ ...e, points: e.points.map((q): Pt => [q[0] + sx, q[1] + sy]), lx: e.lx === undefined ? e.lx : e.lx + sx, ly: e.ly === undefined ? e.ly : e.ly + sy })) };
}

export async function layout(g: Graph): Promise<Placed> {
  elk ??= engine();
  const e = await elk;
  const lines = new Map(g.nodes.map((n) => [n.id, n.kind === "fork" || n.kind === "join" ? [] : wrap(n.label, chars(n.kind))]));
  const height = (n: GNode) => SIZE[n.kind][1] + (n.kind === "task" || n.kind === "stub" ? Math.max(0, (lines.get(n.id)!.length - 2) * 16) : 0)
    + (n.kind === "task" && n.who ? 16 : 0);   // regel met uitvoerder of eigenaar onderaan
  const root: ElkNode = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered", "elk.direction": "DOWN", "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES", "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.spacing.nodeNode": "28", "elk.layered.spacing.nodeNodeBetweenLayers": "36", "elk.spacing.edgeLabel": "4",
      "elk.layered.spacing.edgeNodeBetweenLayers": "16", "elk.edgeLabels.inline": "false", "elk.padding": "[top=8,left=8,bottom=8,right=8]",
    },
    // Zijtakken en verwijzingen achteraan, zodat elk ze rechts van de hoofdlijn zet.
    children: [...g.nodes.filter((n) => !n.side && n.kind !== "stub"), ...g.nodes.filter((n) => n.side || n.kind === "stub")]
      .map((n) => ({ id: n.id, width: SIZE[n.kind][0], height: height(n) })),
    edges: g.edges.map((ed): ElkExtendedEdge => ({ id: ed.id, sources: [ed.from], targets: [ed.to],
      labels: ed.label ? [{ id: `${ed.id}l`, text: ed.label, width: ed.label.length * 7 + 6, height: 14 }] : undefined })),
  };
  const out = await e.layout(root);
  const pos = new Map((out.children ?? []).map((c) => [c.id, c]));
  return {
    width: Math.ceil(out.width ?? 0), height: Math.ceil(out.height ?? 0),
    nodes: g.nodes.map((n) => { const c = pos.get(n.id)!; return { ...n, x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0, lines: lines.get(n.id)! }; }),
    edges: (out.edges ?? []).map((oe) => {
      const ed = g.edges.find((x) => x.id === oe.id)!;
      const s = (oe as ElkExtendedEdge).sections?.[0];
      const points: [number, number][] = s ? [[s.startPoint.x, s.startPoint.y], ...(s.bendPoints ?? []).map((p): [number, number] => [p.x, p.y]), [s.endPoint.x, s.endPoint.y]] : [];
      const l = oe.labels?.[0];
      return { ...ed, points, lx: l ? (l.x ?? 0) : undefined, ly: l ? (l.y ?? 0) + 11 : undefined };
    }),
  };
}
