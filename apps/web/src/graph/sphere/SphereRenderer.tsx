// Renderer "bol": 3D-bol op een canvas. Kent alleen het neutrale graafcontract (../contract), geen API en geen teksten.
// Lay-out (krachtenmodel), langzame rotatie, opgelicht pad. Kleuren komen uit CSS-variabelen (--ns-graph-*).
import { useEffect, useRef } from "react";
import type { GraphData, GraphViewProps } from "../contract";

const R = 330, F = 1300, TILT = 0.32, REVEAL = 170;
const SIZE: Record<string, number> = { policy: 6.5, department: 5.5, process: 4.2, task: 3.2, step: 2.4, guideline: 3.8, hidden: 2.4, other: 3 };
const LEN: Record<string, number> = { department: 70, process: 56, task: 38, step: 27 };
type P = { title: string | null; id: string; kind: string; x: number; y: number; z: number; vx: number; vy: number; vz: number; ph: number; parent: string | null; wx: number; wy: number; wz: number; ps: number; dp: number; pulse: number };
type L = { a: P; b: P; len: number; x: boolean };

const kindKey = (k: string) => (k in SIZE ? k : "other");
const parseHex = (h: string): [number, number, number] => { const m = /^#([0-9a-f]{6})$/i.exec(h.trim()); return m ? [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)] : [150, 160, 180]; };

function layout(data: GraphData) {
  let seed = 11; const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const by = new Map<string, P>();
  const parent = new Map(data.edges.filter((e) => e.kind === "part_of").map((e) => [e.from, e.to]));
  const nodes: P[] = data.nodes.map((n) => { const p: P = { title: n.title, id: n.id, kind: n.kind, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ph: rnd() * 6.28, parent: parent.get(n.id) ?? null, wx: 0, wy: 0, wz: 0, ps: 1, dp: 1, pulse: -1e9 }; by.set(n.id, p); return p; });
  const links: L[] = [];
  for (const e of data.edges) { const a = by.get(e.from), b = by.get(e.to); if (!a || !b) continue; const part = e.kind === "part_of"; links.push({ a: b, b: a, len: part ? LEN[a.kind] ?? 60 : 70, x: !part }); }
  const depts = nodes.filter((n) => n.kind === "department");
  const done = new Set<string>();
  const place = (n: P) => {
    if (done.has(n.id)) return; done.add(n.id);
    const p = n.parent ? by.get(n.parent) : undefined;
    if (p) { place(p); const s = n.kind === "department" ? 60 : 50; n.x = p.x + (rnd() - 0.5) * s; n.y = p.y + (rnd() - 0.5) * s; n.z = p.z + (rnd() - 0.5) * s; }
    else { const a = rnd() * 6.28, u = rnd() * 2 - 1, r = rnd() * R * 0.8, q = Math.sqrt(1 - u * u); n.x = Math.cos(a) * q * r; n.y = Math.sin(a) * q * r; n.z = u * r; }
  };
  nodes.forEach(place);
  depts.forEach((d, i) => { const a = (i / depts.length) * 6.28; d.x = Math.cos(a) * 170; d.y = Math.sin(a) * 170; d.z = (rnd() - 0.5) * 200; });
  const tick = (cool: number) => {
    const n = nodes.length;
    for (let i = 0; i < n; i++) { const a = nodes[i]; for (let j = i + 1; j < n; j++) { const b = nodes[j]; let dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z, d2 = dx * dx + dy * dy + dz * dz; if (d2 > 16000) continue; if (d2 < 30) d2 = 30; const d = Math.sqrt(d2), f = 230 / d2; dx = (dx / d) * f; dy = (dy / d) * f; dz = (dz / d) * f; a.vx += dx; a.vy += dy; a.vz += dz; b.vx -= dx; b.vy -= dy; b.vz -= dz; } }
    for (const l of links) { const dx = l.b.x - l.a.x, dy = l.b.y - l.a.y, dz = l.b.z - l.a.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1, f = (d - l.len) * 0.045 * (l.x ? 0.6 : 1); const fx = (dx / d) * f, fy = (dy / d) * f, fz = (dz / d) * f; l.a.vx += fx; l.a.vy += fy; l.a.vz += fz; l.b.vx -= fx; l.b.vy -= fy; l.b.vz -= fz; }
    for (const p of nodes) { p.vx -= p.x * 0.0035; p.vy -= p.y * 0.0035; p.vz -= p.z * 0.0035; const d = Math.hypot(p.x, p.y, p.z); if (d > R) { const k = (d - R) * 0.08; p.vx -= (p.x / d) * k; p.vy -= (p.y / d) * k; p.vz -= (p.z / d) * k; } p.vx *= 0.8; p.vy *= 0.8; p.vz *= 0.8; const sp = Math.hypot(p.vx, p.vy, p.vz), m = 9 * cool; if (sp > m) { p.vx *= m / sp; p.vy *= m / sp; p.vz *= m / sp; } p.x += p.vx; p.y += p.vy; p.z += p.vz; }
  };
  for (let i = 0; i < 520; i++) tick(1 - i / 650);
  return { nodes, links, by };
}

export default function SphereRenderer({ data, highlight, pulse, onHover, onReady }: GraphViewProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ highlight, onHover });
  live.current = { highlight, onHover };
  const pulseRef = useRef<{ id: string; n: number } | null>(null);
  const model = useRef<ReturnType<typeof layout> | null>(null);
  const hlStart = useRef(0);

  useEffect(() => { hlStart.current = performance.now(); }, [highlight]);
  useEffect(() => { if (pulse && pulse.n !== pulseRef.current?.n) { pulseRef.current = pulse; const p = model.current?.by.get(pulse.id); if (p) p.pulse = performance.now(); } }, [pulse]);

  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const ctx = cv.getContext("2d"); if (!ctx) return;
    const m = layout(data); model.current = m; onReady?.();
    const css = getComputedStyle(cv);
    const col = (name: string) => css.getPropertyValue(name).trim();
    const rest = parseHex(col("--ns-graph-rest")), grey = col("--ns-graph-hidden"), edgeCol = col("--ns-graph-edge");
    const bg = col("--ns-sphere-bg"), ink = col("--ns-sphere-ink");
    const glow = ["--ns-graph-glow-1", "--ns-graph-glow-2", "--ns-graph-glow-3"].map(col);
    const kc: Record<string, string> = {}; for (const k of Object.keys(SIZE)) kc[k] = col(`--ns-graph-${k}`);
    const colorOf = (k: string) => kc[kindKey(k)] ?? kc.other;
    const mix = (c: string | [number, number, number], d: number) => { const t = typeof c === "string" ? parseHex(c) : c; const h = (i: number) => Math.round(rest[i] + (t[i] - rest[i]) * d).toString(16).padStart(2, "0"); return `#${h(0)}${h(1)}${h(2)}`; };
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let W = 0, H = 0, dpr = 1;
    const resize = () => { dpr = Math.min(devicePixelRatio || 1, 2); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; };
    resize();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => resize()) : null; ro?.observe(cv);
    const CT = Math.cos(TILT), ST = Math.sin(TILT);
    const cam = { x: 0, y: 0, k: 1, cx: 0, cy: 0 }; let init = false, dim = 0, raf = 0, mx = -1, my = -1;
    const order = m.nodes.slice();
    const project = (t: number) => { const th = reduce ? 0 : t * 0.00006, c = Math.cos(th), s = Math.sin(th); for (const n of m.nodes) { const x = n.x + (reduce ? 0 : Math.sin(t / 2200 + n.ph) * 1.4), y = n.y + (reduce ? 0 : Math.cos(t / 2600 + n.ph) * 1.4); const x1 = x * c + n.z * s, z1 = -x * s + n.z * c; const y2 = y * CT - z1 * ST, z2 = y * ST + z1 * CT; n.wx = x1; n.wy = y2; n.wz = z2; n.ps = F / (F - z2); n.dp = (z2 + R) / (2 * R); } };
    const target = () => {
      const hl = live.current.highlight; const base = Math.min(W, H + 40) / (2 * R + 60) * 1.35;
      if (!hl?.length) return { x: 0, y: 0, k: base, cx: W / 2, cy: H / 2 };
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const id of hl) { const n = m.by.get(id); if (!n) continue; x0 = Math.min(x0, n.wx); x1 = Math.max(x1, n.wx); y0 = Math.min(y0, n.wy); y1 = Math.max(y1, n.wy); }
      const aw = W < 700 ? W : W - 420, k = Math.min(2.6, Math.max(base, Math.min((aw * 0.78) / Math.max(60, x1 - x0), (H * 0.78) / Math.max(60, y1 - y0))));
      return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, k, cx: aw / 2, cy: H / 2 };
    };
    const sx = (n: P) => (n.wx - cam.x) * cam.k * n.ps + cam.cx, sy = (n: P) => (n.wy - cam.y) * cam.k * n.ps + cam.cy;
    const rank = () => { const hl = live.current.highlight; const r = new Map<string, number>(); hl?.forEach((id, i) => r.set(id, i)); return r; };
    const onMove = (e: MouseEvent) => { const b = cv.getBoundingClientRect(); mx = e.clientX - b.left; my = e.clientY - b.top; };
    const onLeave = () => { mx = -1; };
    cv.addEventListener("mousemove", onMove); cv.addEventListener("mouseleave", onLeave);
    let lastHover: string | null = null;
    const frame = (now: number) => {
      project(now);
      const tg = target(); if (!init) { Object.assign(cam, tg); init = true; }
      for (const k of ["x", "y", "k", "cx", "cy"] as const) cam[k] += (tg[k] - cam[k]) * 0.06;
      const hl = live.current.highlight, ranks = rank(); dim += ((hl ? 1 : 0) - dim) * 0.05;
      const lit = (n: P) => { const i = ranks.get(n.id); return i !== undefined && n.kind !== "hidden" && now - hlStart.current > i * REVEAL; };
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const gx = (0 - cam.x) * cam.k + cam.cx, gy = (0 - cam.y) * cam.k + cam.cy, gr = (R + 30) * cam.k * 1.04;
      const g = ctx.createRadialGradient(gx, gy, gr * 0.1, gx, gy, gr);
      g.addColorStop(0, glow[0]); g.addColorStop(0.75, glow[1]); g.addColorStop(1, glow[2]);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(gx, gy, gr, 0, 6.29); ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = edgeCol; ctx.globalAlpha = 1 - dim * 0.65; ctx.beginPath();
      for (const l of m.links) { if (hl && lit(l.a) && lit(l.b)) continue; ctx.moveTo(sx(l.a), sy(l.a)); ctx.lineTo(sx(l.b), sy(l.b)); }
      ctx.stroke(); ctx.globalAlpha = 1;
      if (hl) { ctx.lineWidth = 1.8; for (const l of m.links) { if (!(lit(l.a) && lit(l.b))) continue; const c = colorOf((l.x ? l.b : l.b.parent === l.a.id ? l.b : l.a).kind); ctx.strokeStyle = c; ctx.shadowColor = c; ctx.shadowBlur = 10; ctx.beginPath(); ctx.moveTo(sx(l.a), sy(l.a)); ctx.lineTo(sx(l.b), sy(l.b)); ctx.stroke(); } ctx.shadowBlur = 0; }
      order.sort((p, q) => p.wz - q.wz);
      let hover: P | null = null, hd = 10;
      for (const n of order) {
        const x = sx(n), y = sy(n), kk = kindKey(n.kind), c = n.kind === "hidden" ? grey : colorOf(n.kind);
        if (x < -20 || x > W + 20 || y < -20 || y > H + 20) continue;
        const on = lit(n), depth = 0.35 + 0.65 * n.dp, rb = SIZE[kk] * Math.min(1.6, Math.max(0.8, cam.k * 1.1)) * n.ps; let r = rb, a: number;
        const fill = n.kind === "hidden" ? mix(parseHex(grey), dim) : mix(c, dim);
        ctx.fillStyle = fill;
        if (on) { r *= 1.9; a = 1; ctx.shadowColor = c; ctx.shadowBlur = 16; ctx.fillStyle = c; }
        else if (n.kind === "hidden") { a = (0.9 - dim * 0.45) * depth; ctx.shadowBlur = 0; }
        else { a = (0.95 - dim * 0.78) * depth; ctx.shadowColor = fill; ctx.shadowBlur = (1 - dim) * 9 * depth; }
        ctx.globalAlpha = a; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.29); ctx.fill(); ctx.shadowBlur = 0; ctx.globalAlpha = 1;
        if (now - n.pulse < 1200) { const p = (now - n.pulse) / 1200; ctx.strokeStyle = c; ctx.globalAlpha = 1 - p; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r + 4 + p * 26, 0, 6.29); ctx.stroke(); ctx.globalAlpha = 1; }
        if (mx >= 0 && n.dp > 0.35) { const d = Math.hypot(mx - x, my - y); if (d <= hd) { hd = d; hover = n; } }
      }
      if (hl) {
        ctx.font = "500 11px system-ui, sans-serif"; ctx.textBaseline = "middle";
        for (const id of hl) { const n = m.by.get(id); if (!n?.title || !lit(n)) continue; const age = Math.min(1, (now - hlStart.current - (ranks.get(id) ?? 0) * REVEAL) / 300);
          const x = sx(n) + SIZE[kindKey(n.kind)] * 1.9 * Math.min(1.6, Math.max(0.8, cam.k * 1.1)) * n.ps + 5, y = sy(n);
          ctx.globalAlpha = age * (0.5 + 0.5 * n.dp); ctx.lineWidth = 3; ctx.strokeStyle = bg; ctx.strokeText(n.title, x, y); ctx.fillStyle = ink; ctx.fillText(n.title, x, y); ctx.globalAlpha = 1; }
      }
      const hid = (hover as P | null)?.id ?? null;
      if (hid !== lastHover || hid) { lastHover = hid; live.current.onHover?.(hover ? { id: (hover as P).id, x: mx, y: my } : null); }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro?.disconnect(); cv.removeEventListener("mousemove", onMove); cv.removeEventListener("mouseleave", onLeave); };
  }, [data]);

  return <canvas ref={ref} className="sphere-canvas" role="img" aria-label="" />;
}
