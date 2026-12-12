// Schema bewerken met slepen (alleen desktop). React Flow (@xyflow/react, MIT) doet canvas, slepen, pijlen trekken en
// selecteren; pijlen trekken/omhangen stuurt de volgorde (connect in flowEdit.ts); de bron blijft de volgorde in de flow-API. Wijzigingen zijn een
// concept (flowEdit.ts: lijst Op's, lokaal toegepast); pas bij "Opslaan" en na de impactmelding gaan ze als bestaande
// API-aanroepen naar de server, in volgorde (niet atomair: bij een fout stopt het en laadt de lijst opnieuw). Vrije posities
// worden bewaard (flow_x/flow_y). Geladen pas als iemand "Bewerk schema" opent. React Flow-logo verborgen (proOptions.hideAttribution).
import { Background, BaseEdge, ConnectionMode, Controls, EdgeLabelRenderer, getSmoothStepPath, Handle, MiniMap, NodeToolbar, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type Edge, type EdgeProps, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/style.css";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { api, type Agent, type FlowItem, type FlowLook } from "../api";
import { useT } from "../i18n";
import { useApi } from "../useApi";
import { buildGraph, type GEdge, type GNode } from "./flowGraph";
import { setPerformer, addOp, afterAt, connect, draftItems, execOp, impact, prevOf, tmpId, type ArrowMode, type Op } from "./flowEdit";
import { layout } from "./flowLayout";

type Data = GNode & { lines: string[]; editable: boolean };
type FNode = Node<Data, "flow">;
type FEdge = Edge<{ g: GEdge }>;
type Kind = "task" | "decision";
const DND = "application/x-nordstyr-flow";

type Act = { rename: (id: string, title: string) => void; remove: (id: string) => void; busy: boolean; single: boolean;
  lookable: (g?: GEdge) => boolean; setLook: (g: GEdge, look: FlowLook) => void; toFlow: (x: number, y: number) => { x: number; y: number };
  /** Uitvoerder kiezen in het blok (collega of AI-agent); direct opgeslagen, los van het concept. Null = niet mogelijk. */
  who?: { options: { value: string; label: string; group: "user" | "agent" }[]; value: (id: string) => string; set: (id: string, v: string) => void } | null };
const Actions = createContext<Act>({ rename: () => {}, remove: () => {}, busy: false, single: true, lookable: () => false, setLook: () => {}, toFlow: (x, y) => ({ x, y }) });
const href = (d: Data) => d.id.startsWith("new:") ? null : d.readiness === "gap" ? `#/library/${d.id}/beschrijf` : `#/library/${d.id}`;

function FlowNode({ id, data, selected }: NodeProps<FNode>) {
  const t = useT();
  const act = useContext(Actions);
  const k = data.kind;
  const link = data.editable ? href(data) : null;
  const cls = `fe-node fe-${k}${data.side ? " fe-side" : ""}${data.readiness ? ` fe-${data.readiness}` : ""}${selected ? " fe-sel" : ""}`;
  return (
    <div className={cls}>
      {k === "decision" && <svg className="fe-dia" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,50 50,0 100,50 50,100" /></svg>}
      {selected && act.single && data.editable && !act.busy
        ? <input className="fe-input nodrag" aria-label={t("Naam")} autoFocus defaultValue={data.label}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => { const v = e.currentTarget.value.trim(); if (v && v !== data.label) act.rename(id, v); }}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = data.label; e.currentTarget.blur(); } }} />
        : <span className="fe-label">{k === "stub" ? `↗ ${data.label}` : k === "start" || k === "end" ? t(data.label) : data.label}</span>}
      {k === "task" && data.who && <span className={`fe-who${data.who.ai ? " fe-who-ai" : ""}`}>{data.who.text}</span>}
      {data.who && <div className="flow-pop fe-pop" role="tooltip">{data.who.rows.map(([r, v]) => <div key={r}><span className="muted">{r}</span> {v}</div>)}</div>}
      {data.editable && (
        <NodeToolbar isVisible={selected && act.single} position={Position.Right} offset={10} className="fe-toolbar">
          <button className="btn btn-quiet btn-sm" disabled={act.busy} onClick={() => act.remove(id)}>{t("Verwijderen")}</button>
          {k === "task" && act.who && !id.startsWith("new:") && <select className="input fe-who-pick nodrag" aria-label={t("Uitvoerder")} disabled={act.busy}
            value={act.who.value(id)} onChange={(e) => act.who!.set(id, e.target.value)}>
            <option value="">{t("Uitvoerder: erft van boven")}</option>
            <optgroup label={t("Collega's")}>{act.who.options.filter((o) => o.group === "user").map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup>
            <optgroup label={t("AI-agents")}>{act.who.options.filter((o) => o.group === "agent").map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup>
          </select>}
          {link && <a className="btn btn-quiet btn-sm" href={link}>{data.readiness === "gap" ? t("Beschrijf") : t("Open")}{k === "decision" ? ` ${t("(beslisregel)")}` : ""}</a>}
        </NodeToolbar>)}
      {SIDES.map(([h, p]) => <Handle key={h} id={h} type="source" position={p} isConnectable={data.editable || k === "start" || k === "end"} />)}
    </div>);
}
const nodeTypes = { flow: FlowNode };

// Pijl met eigen uiterlijk: label en één knikpunt. Geselecteerd verschijnt een bolletje: slepen = buigen, dubbelklik = recht.
function LookEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, label, selected, data }: EdgeProps<FEdge>) {
  const t = useT();
  const act = useContext(Actions);
  const g = data?.g, look = g?.look ?? null;
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const bend = drag ?? (look?.bx != null && look.by != null ? { x: look.bx, y: look.by } : null);
  let path: string, lx: number, ly: number;
  if (bend) { path = `M${sourceX},${sourceY} L${bend.x},${bend.y} L${targetX},${targetY}`; lx = bend.x; ly = bend.y; }
  else [path, lx, ly] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const text = g?.branch ? label : look?.label ?? label;
  const can = selected && act.lookable(g);
  const at = (dy: number) => ({ transform: `translate(-50%, -50%) translate(${lx}px, ${ly + dy}px)` });
  return (<>
    <BaseEdge id={id} path={path} markerEnd={markerEnd} />
    <EdgeLabelRenderer>
      {text && <div className="fe-elabel" style={at(can ? -16 : 0)}>{typeof text === "string" ? t(text) : text}</div>}
      {can && g && (
        <div className="fe-bend nodrag nopan" style={at(0)} title={t("Sleep om de pijl te buigen; dubbelklik om hem recht te zetten")}
          onPointerDown={(e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); setDrag(act.toFlow(e.clientX, e.clientY)); }}
          onPointerMove={(e) => { if (drag) setDrag(act.toFlow(e.clientX, e.clientY)); }}
          onPointerUp={() => { if (drag) act.setLook(g, { ...look, bx: Math.round(drag.x), by: Math.round(drag.y) }); setDrag(null); }}
          onDoubleClick={(e) => { e.stopPropagation(); const { bx: _x, by: _y, ...rest } = look ?? {}; act.setLook(g, rest); }} />)}
    </EdgeLabelRenderer>
  </>);
}
const edgeTypes = { look: LookEdge };
const isNew = (id: string) => id.startsWith("new:");
// Handvatten op alle vier de kanten (ConnectionMode.Loose: elk handvat is begin en eind). Een pijl kiest zelf de kanten
// die naar elkaar toe wijzen, op basis van waar de blokken staan.
const SIDES = [["t", Position.Top], ["r", Position.Right], ["b", Position.Bottom], ["l", Position.Left]] as const;
// Volgordepijl die je mag omhangen: begint bij Start of een taak (niet bij splits-/samenvoegbalk).
const seqEdge = (ns: GNode[], from: string, to: string) => {
  const k = (id: string) => ns.find((n) => n.id === id)?.kind;
  return (k(from) === "start" || k(from) === "task") && k(to) !== "fork" && k(to) !== "join";
};
type Pt = { x: number; y: number };
const mid = (n?: FNode): Pt | null => n ? { x: n.position.x + (n.width ?? 0) / 2, y: n.position.y + (n.height ?? 0) / 2 } : null;
const side = (from: Pt, to: Pt): "t" | "r" | "b" | "l" => {
  const dx = to.x - from.x, dy = to.y - from.y;
  return Math.abs(dy) >= Math.abs(dx) / 2 ? (dy >= 0 ? "b" : "t") : (dx >= 0 ? "r" : "l");
};
const flip = { t: "b", b: "t", l: "r", r: "l" } as const;
/** Kanten van een pijl: naar elkaar toe; met een knik: het begin wijst naar de knik en het eind komt uit de knik. */
function sides(a?: FNode, b?: FNode, bend?: Pt | null): { sourceHandle: string; targetHandle: string } {
  const pa = mid(a), pb = mid(b);
  if (!pa || !pb) return { sourceHandle: "b", targetHandle: "t" };
  if (bend) return { sourceHandle: side(pa, bend), targetHandle: side(pb, bend) };
  const s0 = side(pa, pb);
  return { sourceHandle: s0, targetHandle: flip[s0] };
}

// draft = nieuw proces tekenen (Capture): opslaan schrijft niets naar de kennisbank maar geeft het getekende schema aan
// onSubmit (dat er een importvoorstel van maakt). Zelfde editor, zelfde concept en dezelfde impactmelding.
export type Props = { id: string; items: FlowItem[]; noun: string; onChange: () => void; onDirty?: (dirty: boolean) => void;
  draft?: { onSubmit: (items: FlowItem[]) => Promise<void> } };
export default function FlowCanvas(p: Props) {
  return <ReactFlowProvider><Canvas {...p} /></ReactFlowProvider>;
}

function Canvas({ id, items: base, noun, onChange, onDirty, draft }: Props) {
  const t = useT();
  const rf = useReactFlow<FNode, FEdge>();
  const [nodes, setNodes] = useState<FNode[]>([]);
  const [edges, setEdges] = useState<FEdge[]>([]);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [relabel, setRelabel] = useState<{ g: GEdge; label: string } | null>(null);
  const loose = useRef(new Map<string, { x: number; y: number }>());   // Start/Einde los versleept (alleen weergave)
  const pendingSel = useRef<string | null>(null);   // nieuw blok: na plaatsing geselecteerd zodat je meteen de naam typt
  // Start en Einde staan los in de editor; pas als je er zelf een pijl naartoe/vandaan trekt, wordt die getekend.
  const [linked, setLinked] = useState({ start: false, end: false });
  const [ops, setOps] = useState<Op[]>([]);
  const hist = useRef<{ past: Op[][]; future: Op[][]; ops: Op[]; clip: { kind: Kind; title: string }[] }>({ past: [], future: [], ops: [], clip: [] });
  const [sel, setSel] = useState<string[]>([]);
  const [mode, setMode] = useState<ArrowMode>("seq");
  // React Flow eist een stabiele onSelectionChange; anders blijft hij opnieuw renderen ("Maximum update depth").
  const onSel = useCallback(({ nodes: ns }: { nodes: FNode[] }) => setSel((cur) => {
    const next = ns.map((n) => n.id); if (pendingSel.current && next.length && next[0] !== pendingSel.current) pendingSel.current = null;
    return next.length === cur.length && next.every((x, i) => x === cur[i]) ? cur : next; }), []);
  const commit = (next: Op[]) => { hist.current.past.push(hist.current.ops); hist.current.future = []; hist.current.ops = next; setOps(next); };
  const reset = () => { hist.current = { ...hist.current, past: [], future: [], ops: [] }; setOps([]); };
  const undo = () => { const h = hist.current; const p = h.past.pop(); if (!p) return; h.future.push(h.ops); h.ops = p; setOps(p); setMsg(null); };
  const redo = () => { const h = hist.current; const f = h.future.pop(); if (!f) return; h.past.push(h.ops); h.ops = f; setOps(f); setMsg(null); };
  const [confirming, setConfirming] = useState(false);
  const [tick, setTick] = useState(0);   // opnieuw plaatsen, ook als het concept niet veranderde
  const [busy, setBusy] = useState(false);
  const items = useMemo(() => draftItems(base, ops), [base, ops]);
  const graph = useMemo(() => buildGraph(items), [items]);
  const dirty = ops.length > 0;
  const push = (o: Op) => { setMsg(null); commit(addOp(base, hist.current.ops, o)); };

  useEffect(() => { onDirty?.(dirty); return () => onDirty?.(false); }, [dirty, onDirty]);
  useEffect(() => {   // niet-opgeslagen wijzigingen: waarschuw bij sluiten of wegnavigeren
    if (!dirty) return;
    const before = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    let prev = location.hash, back = false;
    const leave = () => {
      if (back) { back = false; return; }
      if (window.confirm(t("Je hebt niet-opgeslagen wijzigingen in het schema. Weggooien en verlaten?"))) { prev = location.hash; return; }
      back = true; location.hash = prev;
    };
    window.addEventListener("beforeunload", before); window.addEventListener("hashchange", leave);
    return () => { window.removeEventListener("beforeunload", before); window.removeEventListener("hashchange", leave); };
  }, [dirty]);

  const pos = (i: string) => items.find((x) => x.id === i);
  useEffect(() => {
    let live = true;
    layout(graph).then((pl) => {
      if (!live) return;
      setNodes(pl.nodes.map((n) => {
        const editable = n.kind === "task" || n.kind === "decision";
        const it = editable ? pos(n.id) : undefined;
        const own = it && it.x != null && it.y != null;   // eigen plek (vrij geplaatst) gaat voor elkjs
        const lp = n.kind === "start" || n.kind === "end" ? loose.current.get(n.id) : undefined;
        return { id: n.id, type: "flow", position: lp ?? (own ? { x: it!.x!, y: it!.y! } : { x: n.x, y: n.y }), width: n.w, height: n.h,
          draggable: editable || n.kind === "start" || n.kind === "end", selected: pendingSel.current === n.id,
          selectable: editable, deletable: editable, data: { ...n, editable: editable || n.kind === "stub" } };
      }));
      setEdges(pl.edges.map((e) => ({ id: e.id, source: e.from, target: e.to, label: e.label, type: "look",
        className: e.dashed ? "fe-edge fe-dep" : "fe-edge", selectable: true, deletable: !!(e.branch || e.dep),
        reconnectable: e.branch || e.dep ? "target" : seqEdge(pl.nodes, e.from, e.to),
        markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 }, data: { g: e } })));
    }, () => live && setMsg({ text: t("Het schema kon niet worden opgebouwd."), error: true }));
    return () => { live = false; };
  }, [graph, tick]);

  const save = async () => {
    setBusy(true); setMsg(null);
    const ids = new Map<string, string>();
    let done = 0;
    if (draft) {
      try { await draft.onSubmit(draftItems(base, ops)); reset(); }
      catch (e) { setMsg({ text: (e as Error).message || t("Dat lukte niet."), error: true }); }
      finally { setBusy(false); setConfirming(false); }
      return;
    }
    try {
      for (const o of ops) { await execOp(o, id, ids); done++; }
      setMsg({ text: t("Schema opgeslagen") });
    } catch (e) {
      setMsg({ text: `${(e as Error).message || t("Dat lukte niet.")} ${t("{done} van {total} wijzigingen zijn opgeslagen; de rest niet.", { done, total: ops.length })}`, error: true });
    } finally { setBusy(false); setConfirming(false); reset(); onChange(); }
  };
  // Kanten van elke pijl volgen waar de blokken nu staan (ook tijdens slepen).
  const shown = useMemo(() => { const m = new Map(nodes.map((n) => [n.id, n]));
    return edges.filter((e) => !(e.source === "start" && !linked.start) && !(e.target.startsWith("end:") && !e.data?.g.branch && !linked.end))
      .map((e) => { const l = e.data?.g.look, s = sides(m.get(e.source), m.get(e.target), l?.bx != null && l.by != null ? { x: l.bx, y: l.by } : null);
      return { ...e, sourceHandle: l?.from ?? s.sourceHandle, targetHandle: l?.to ?? s.targetHandle }; }); }, [nodes, edges, linked]);
  // Uiterlijk opslaan kan op een tak, een "pas na" of een volgordepijl uit een onderdeel; niet op nog niet opgeslagen takken
  // of afhankelijkheden, en niet op pijlen van Start of een groepsbalk (die hebben geen eigenaar).
  const lookable = (g?: GEdge) => !!g && (g.branch ? !isNew(g.branch.id) : g.dep ? !isNew(g.dep.id) : !!g.owner);
  const lookOp = (g: GEdge, l: FlowLook): Op | null => {
    const clean = Object.fromEntries(Object.entries(l ?? {}).filter(([, v]) => v !== undefined && v !== "")) as NonNullable<FlowLook>;
    const look = Object.keys(clean).length ? clean : null;
    return g.branch ? { t: "branchlook", decision: g.branch.decision, bid: g.branch.id, look }
      : g.dep ? { t: "deplook", node: g.dep.node, did: g.dep.id, look } : g.owner ? { t: "look", id: g.owner, look } : null;
  };
  const ys = () => new Map(rf.getNodes().filter((n) => n.data.editable).map((n) => [n.id, n.position.y + (n.height ?? 0) / 2]));
  const gnode = (nid: string | null) => nodes.find((n) => n.id === nid)?.data;

  const onConnect = (c: Connection) => {
    const a = gnode(c.source), b = gnode(c.target);
    const main = items.filter((i) => i.flow_lane !== "side");
    if (mode === "seq" && a?.kind === "start" && b && b.id === main[0]?.id) { setLinked((l) => ({ ...l, start: true })); return; }
    if (mode === "seq" && b?.kind === "end" && a?.kind === "task" && a.id === items[items.length - 1]?.id) { setLinked((l) => ({ ...l, end: true })); return; }
    if (mode === "seq" && (a?.kind === "start" || b?.kind === "end") && a?.kind !== "decision") setLinked((l) => ({ start: l.start || a?.kind === "start", end: l.end || b?.kind === "end" }));
    const r = connect(gnode(c.source), gnode(c.target), items, mode);
    if ("error" in r) setMsg({ text: r.error, error: true }); else { const { text, ...op } = r; push(op as Op); setMsg({ text }); }
  };
  // Slepen (een of meer blokken): plek wordt bewaard; de volgorde volgt de hoogte waar het blok neerkomt.
  const onDragStop = (_: unknown, _n: FNode, dragged: FNode[]) => {
    let next = hist.current.ops;
    for (const n of dragged) if (n.data.kind === "start" || n.data.kind === "end") loose.current.set(n.id, { ...n.position });
    dragged = dragged.filter((n) => n.data.editable);
    if (!dragged.length) return;
    for (const n of [...dragged].sort((p, q) => p.position.y - q.position.y)) {
      const cur = draftItems(base, next);
      const after = afterAt(cur, ys(), n.position.y + (n.height ?? 0) / 2, n.id);
      if (after !== prevOf(cur, n.id)) next = addOp(base, next, { t: "move", id: n.id, after });
      next = addOp(base, next, { t: "pos", id: n.id, x: Math.round(n.position.x), y: Math.round(n.position.y) });
    }
    setMsg(null); commit(next);
  };
  const selected = () => rf.getNodes().filter((n) => n.selected && n.data.editable).map((n) => n.id);
  const removeSel = () => { const ids = selected(); if (ids.length) void rf.deleteElements({ nodes: ids.map((id) => ({ id })) }); };
  const copy = () => {
    const ids = new Set(selected());
    hist.current.clip = items.filter((i) => ids.has(i.id)).map((i) => ({ kind: i.flow_kind, title: i.title }));
    setMsg({ text: hist.current.clip.length ? t("{n} gekopieerd (alleen naam en soort; inhoud niet)", { n: hist.current.clip.length }) : t("Selecteer eerst iets om te kopiëren.") });
  };
  const paste = () => {
    const clip = hist.current.clip; if (!clip.length) return;
    const ids = new Set(selected());
    let after: string | null = [...items].reverse().find((i) => ids.has(i.id))?.id ?? items[items.length - 1]?.id ?? null;
    let next = hist.current.ops;
    for (const c of clip) { const nid = tmpId(); next = addOp(base, next, { t: "add", id: nid, kind: c.kind, title: `${c.title} (kopie)`, after }); after = nid; }
    setMsg(null); commit(next);
  };
  const arrange = () => {
    let next = hist.current.ops;
    for (const i of items) if (i.x != null) next = addOp(base, next, { t: "pos", id: i.id, x: null, y: null });
    for (const e of graph.edges) if (e.look?.bx != null && lookable(e)) next = addOp(base, next, lookOp(e, (({ bx: _x, by: _y, ...r }) => r)(e.look))!);   // knikken horen bij de oude plek
    setMsg(null); commit(next); setTick((t) => t + 1);
  };
  // Klaar? Dan moet Start via de blokken bij Einde komen (met de pijlen zoals getekend); anders mag het niet door.
  const startSave = () => {
    const es = graph.edges.filter((e) => !(e.from === "start" && !linked.start) && !(e.to.startsWith("end:") && !e.branch && !linked.end));
    const seen = new Set(["start"]), q = ["start"];
    while (q.length) { const c = q.pop()!; for (const e of es) if (e.from === c && !seen.has(e.to)) { seen.add(e.to); q.push(e.to); } }
    if (![...seen].some((x) => x.startsWith("end:"))) {
      setMsg({ text: t("Het schema is nog niet af: Start moet via de blokken met Einde verbonden zijn. Trek een pijl van Start naar het eerste blok en van het laatste blok naar Einde."), error: true });
      return;
    }
    setMsg(null); setConfirming(true);
  };
  const keys = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea")) return;
    const m = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (m && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (m && k === "y") { e.preventDefault(); redo(); }
    else if (m && k === "c") { e.preventDefault(); copy(); }
    else if (m && k === "v") { e.preventDefault(); paste(); }
  };
  // Verwijderen: alles komt in het concept; React Flow verwijdert zelf niets.
  const onBeforeDelete = async ({ nodes: ns, edges: es }: { nodes: FNode[]; edges: FEdge[] }) => {
    const own = es.filter((e) => !ns.some((n) => n.id === e.source || n.id === e.target));
    let next = hist.current.ops, any = false;
    for (const e of own) {
      const g = e.data?.g;
      const o: Op | null = g?.branch ? { t: "unbranch", decision: g.branch.decision, bid: g.branch.id }
        : g?.dep ? { t: "undep", node: g.dep.node, did: g.dep.id } : null;
      if (o) { next = addOp(base, next, o); any = true; }
    }
    for (const n of ns) { next = addOp(base, next, { t: "remove", id: n.id }); any = true; }
    if (any) { setMsg(null); commit(next); }
    else if (own.length) setMsg({ text: t("Deze pijl is de volgorde. Sleep het pijlpunt naar een ander blok om hem om te hangen."), error: true });
    return false;
  };

  // Uitvoerder per blok (besluit Guus 11 dec 2026): alleen bestaande onderdelen, niet in een tekenvoorstel.
  const dir = useApi<{ users: { id: string; name: string }[] }>(draft ? null : "/v1/directory");
  const agents = useApi<{ agents: Agent[] }>(draft ? null : "/v1/agents");
  const whoOptions = useMemo(() => [
    ...(dir.data?.users ?? []).map((u) => ({ value: `user:${u.id}`, label: u.name, group: "user" as const })),
    ...(agents.data?.agents ?? []).filter((a) => a.status === "active").map((a) => ({ value: `agent:${a.id}`, label: `${a.name} (AI)`, group: "agent" as const }))],
  [dir.data, agents.data]);
  const whoValue = (nid: string) => { const p = base.find((i) => i.id === nid)?.people?.performer; return p && !p.via ? `${p.kind}:${p.id}` : ""; };
  const setWho = (nid: string, v: string) => {
    const [kind, pid] = v.split(":");
    setBusy(true);
    setPerformer(nid, v ? { kind, id: pid } : null)
      .then(() => { setMsg({ text: t("Uitvoerder opgeslagen.") }); onChange(); }, (e: Error) => setMsg({ text: e.message, error: true }))
      .finally(() => setBusy(false));
  };

  const actions = useMemo<Act>(() => ({ busy, single: sel.length <= 1,
    who: draft || !dir.data ? null : { options: whoOptions, value: whoValue, set: setWho }, rename: (nid: string, title: string) => push({ t: "rename", id: nid, title }),
    remove: (nid: string) => void rf.deleteElements({ nodes: [{ id: nid }] }), lookable: (g) => !busy && lookable(g),
    setLook: (g, look) => { const o = lookOp(g, look); if (o) push(o); }, toFlow: (x, y) => rf.screenToFlowPosition({ x, y }) }),
  [busy, base, rf, sel.length, whoOptions, draft, dir.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const onReconnect = (old: FEdge, c: Connection) => {
    const g = old.data?.g, from = gnode(c.source), to = gnode(c.target);
    if (!g || !from || !to) return;
    if (!g.branch && !g.dep) {   // volgordepijl: pijlpunt omhangen = tussenvoegen; begin omhangen = doel komt na het nieuwe begin
      const r = c.source !== old.source ? connect(from, gnode(old.target), items, "seq", true) : connect(from, to, items, "seq", true);
      if ("error" in r) setMsg({ text: r.error, error: true }); else { const { text, ...op } = r; push(op as Op); setMsg({ text }); }
      return;
    }
    if (c.source !== old.source) { setMsg({ text: t("Hang een tak of \"pas na\" alleen om aan de kant van het doel."), error: true }); return; }
    if (g.branch) {
      if (to.kind === "end") push({ t: "rebranch", decision: g.branch.decision, bid: g.branch.id, kind: "end", target_id: null, end_label: to.label });
      else if (to.kind === "task" || to.kind === "decision") push({ t: "rebranch", decision: g.branch.decision, bid: g.branch.id, kind: "node", target_id: to.id, end_label: null });
      else setMsg({ text: t("Een tak gaat naar een taak, beslispunt of einde."), error: true });
    } else if (g.dep) {
      const r = connect(from, to, items, "dep");
      if ("error" in r) { setMsg({ text: r.error, error: true }); return; }
      push({ t: "undep", node: g.dep.node, did: g.dep.id }); const { text: _t, ...op } = r; push(op as Op);
    }
  };

  const label = (k: Kind) => (k === "decision" ? t("Beslispunt") : `${noun.charAt(0).toUpperCase()}${noun.slice(1)}`);
  // Blok direct op het bord zetten met een standaardnaam; de naam geef je daarna (blok is geselecteerd, tik om te typen).
  const place = (kind: Kind, after: string | null, at?: { x: number; y: number }) => {
    const nid = tmpId();
    pendingSel.current = nid;
    push({ t: "add", id: nid, kind, title: label(kind), after });
    if (at) push({ t: "pos", id: nid, x: Math.round(at.x - 80), y: Math.round(at.y - 24) });   // blok blijft waar je hem neerzet
  };
  const onDrop = (e: DragEvent) => {
    const kind = e.dataTransfer.getData(DND) as Kind;
    if (kind !== "task" && kind !== "decision") return;
    e.preventDefault();
    place(kind, afterAt(items, ys(), rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }).y), rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  };
  const chip = (k: Kind) => (
    <button key={k} className={`btn btn-secondary btn-sm fe-chip fe-chip-${k}`} draggable disabled={busy}
      onDragStart={(e) => { e.dataTransfer.setData(DND, k); e.dataTransfer.effectAllowed = "move"; }}
      onClick={() => place(k, items[items.length - 1]?.id ?? null)}>+ {label(k)}</button>);

  return (
    <Actions.Provider value={actions}>
    <div className="fe" onKeyDown={keys}>
      <div className="fe-bar row">
        <span className="muted">{t("Nieuwe pijl:")}</span>
        <span className="fe-seg" role="group" aria-label={t("Soort pijl")}>
          <button className={`btn btn-sm ${mode === "seq" ? "btn-secondary" : "btn-quiet"}`} aria-pressed={mode === "seq"} onClick={() => setMode("seq")}>{t("Volgende stap")}</button>
          <button className={`btn btn-sm ${mode === "dep" ? "btn-secondary" : "btn-quiet"}`} aria-pressed={mode === "dep"} onClick={() => setMode("dep")}>{t("Pas na")}</button>
        </span>
        <span className="fe-sep" />
        <button className="btn btn-quiet btn-sm" disabled={busy || !hist.current.past.length} onClick={undo} title="Ctrl+Z">{t("Ongedaan")}</button>
        <button className="btn btn-quiet btn-sm" disabled={busy || !hist.current.future.length} onClick={redo} title="Ctrl+Shift+Z">{t("Opnieuw")}</button>
        <button className="btn btn-quiet btn-sm" disabled={busy || !sel.length} onClick={copy} title="Ctrl+C">{t("Kopieer")}</button>
        <button className="btn btn-quiet btn-sm" disabled={busy || !hist.current.clip.length} onClick={paste} title="Ctrl+V">{t("Plak")}</button>
        {sel.length > 1 && <button className="btn btn-quiet btn-sm" disabled={busy} onClick={removeSel}>{t("Verwijder selectie ({n})", { n: sel.length })}</button>}
        <button className="btn btn-quiet btn-sm" disabled={busy} onClick={arrange}>{t("Automatisch ordenen")}</button>
        <span className="muted fe-help">{t("Trek een pijl vanaf een punt aan elke kant van een blok naar een ander blok: dat blok komt direct erna; een tweede pijl uit hetzelfde blok laat het tegelijk starten; vanaf een beslispunt wordt het een tak. Sleep een pijlpunt naar een ander blok om de pijl om te hangen. Versleep een onderdeel waarheen je wilt: de plek wordt bewaard en de volgorde volgt de hoogte. Shift+slepen selecteert meerdere. Een nieuw blok krijgt een standaardnaam en is geselecteerd: typ meteen de naam. Start en Einde kun je los verslepen. Klik op een onderdeel om de naam te wijzigen; verwijderen kan met de knop of Delete. Dubbelklik op een pijl voor een tekst (bij een tak: de naam); selecteer een pijl en sleep het bolletje om hem te buigen, dubbelklik op het bolletje om hem recht te zetten. Opslaan kan pas als Start via de blokken met Einde verbonden is. Niets wordt bewaard tot je op Opslaan klikt.")}</span>
      </div>
      {dirty && !confirming && (
        <div className="fe-panel row" role="status">
          <span><strong>{ops.length} {ops.length === 1 ? t("wijziging") : t("wijzigingen")}</strong> {t("in concept, nog niet opgeslagen.")}</span>
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={startSave}>{draft ? t("Indienen als voorstel…") : t("Opslaan…")}</button>
          <button className="btn btn-quiet btn-sm" disabled={busy} onClick={() => commit([])}>{t("Wijzigingen weggooien")}</button>
        </div>)}
      {relabel && (
        <form className="fe-panel row" onSubmit={(e) => { e.preventDefault(); const v = relabel.label.trim(), g = relabel.g;
          if (g.branch) { if (!v) return; push({ t: "rebranch", decision: g.branch.decision, bid: g.branch.id, label: v }); }
          else { const o = lookOp(g, { ...g.look, label: v || undefined }); if (o) push(o); }
          setRelabel(null); }}>
          <label className="field"><span>{relabel.g.branch ? t("Naam van de tak") : t("Tekst bij de pijl (leeg = geen)")}</span>
            <input className="input" autoFocus value={relabel.label} onChange={(e) => setRelabel({ ...relabel, label: e.target.value })} /></label>
          <button className="btn btn-primary btn-sm" disabled={!!relabel.g.branch && !relabel.label.trim()}>{t("Wijzigen")}</button>
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => setRelabel(null)}>{t("Annuleren")}</button>
        </form>)}
      {confirming && (() => { const im = impact(base, ops); return (
        <div className="fe-panel" role="alertdialog" aria-label={t("Opslaan bevestigen")}>
          <p><strong>{draft ? t("Dit proces wordt als voorstel ingediend:") : t("Dit heeft impact op de kennisbank:")}</strong></p>
          <ul>{im.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
          <p>{draft ? t("De eigenaar van de afdeling beoordeelt het voordat het in de kennisbank komt.") : `${im.severe ? `${t("Hier zit inhoud of een ander proces tussen.")} ` : ""}${t("Weet je het zeker?")}`}</p>
          <div className="row">
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void save()}>{draft ? t("Indienen") : t("Opslaan")}</button>
            <button className="btn btn-quiet btn-sm" disabled={busy} onClick={() => setConfirming(false)}>{t("Annuleren")}</button>
          </div>
        </div>); })()}
      {msg && <p className={msg.error ? "fe-msg fe-err" : "fe-msg muted"} role="status">{msg.text}</p>}
      <div className="fe-body">
      <aside className="fe-palette" aria-label={t("Blokken")}>
        <span className="muted fe-pal-h">{t("Blokken")}</span>
        {chip("task")}{chip("decision")}
        <span className="muted fe-pal-n">{t("Sleep een blok naar het canvas en verbind het met een pijl. Start en Einde staan er al; ze zijn pas verbonden als je zelf een pijl trekt.")}</span>
      </aside>
      <div className="fe-canvas" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }} onDrop={onDrop}>
        <ReactFlow<FNode, FEdge> nodes={nodes} edges={shown} nodeTypes={nodeTypes} edgeTypes={edgeTypes} connectionMode={ConnectionMode.Loose}
          // Verwijderen loopt via onBeforeDelete (altijd false), dus hier alleen positie, maat en selectie.
          onNodesChange={(ch) => setNodes((ns) => ch.applyTo(ns))} onEdgesChange={(ch) => setEdges((es) => ch.applyTo(es))}
          onConnect={onConnect} onReconnect={onReconnect}
          onEdgeDoubleClick={(_, e) => { const g = e.data?.g; if (!g) return;
            if (g.branch) { const cur = items.find((i) => i.id === g.branch!.decision)?.branches.find((x) => x.id === g.branch!.id); if (cur) setRelabel({ g, label: cur.label }); }
            else if (lookable(g)) setRelabel({ g, label: g.look?.label ?? "" });
            else setMsg({ text: t("Deze pijl hoort bij Start of een groep en krijgt geen eigen tekst."), error: true }); }} onNodeDragStop={onDragStop} onBeforeDelete={onBeforeDelete}
          snapToGrid snapGrid={[16, 16]} onSelectionChange={onSel}
          nodesConnectable={!busy} nodesDraggable={!busy} connectionRadius={48} deleteKeyCode={["Backspace", "Delete"]} fitView minZoom={0.3} maxZoom={1.5}
          proOptions={{ hideAttribution: true }}>
          <Background gap={16} size={1} />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable />
        </ReactFlow>
      </div>
      </div>
    </div>
    </Actions.Provider>);
}
