// Schema bewerken met slepen (alleen desktop). React Flow (@xyflow/react, MIT) doet canvas, slepen, pijlen trekken en
// selecteren; pijlen trekken/omhangen stuurt de volgorde (connect in flowEdit.ts); de bron blijft de volgorde in de flow-API. Wijzigingen zijn een
// concept (flowEdit.ts: lijst Op's, lokaal toegepast); pas bij "Opslaan" en na de impactmelding gaan ze als bestaande
// API-aanroepen naar de server, in volgorde (niet atomair: bij een fout stopt het en laadt de lijst opnieuw). Vrije posities
// worden bewaard (flow_x/flow_y). Geladen pas als iemand "Bewerk schema" opent. React Flow-logo verborgen (proOptions.hideAttribution).
import { Background, ConnectionMode, Controls, Handle, MiniMap, NodeToolbar, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type Edge, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/style.css";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { api, type FlowItem } from "../api";
import { buildGraph, type GEdge, type GNode } from "./flowGraph";
import { addOp, afterAt, connect, draftItems, execOp, impact, prevOf, tmpId, type ArrowMode, type Op } from "./flowEdit";
import { layout } from "./flowLayout";

type Data = GNode & { lines: string[]; editable: boolean };
type FNode = Node<Data, "flow">;
type FEdge = Edge<{ g: GEdge }>;
type Kind = "task" | "decision";
const DND = "application/x-nordstyr-flow";

const Actions = createContext<{ rename: (id: string, title: string) => void; remove: (id: string) => void; busy: boolean; single: boolean }>(
  { rename: () => {}, remove: () => {}, busy: false, single: true });
const href = (d: Data) => d.id.startsWith("new:") ? null : d.readiness === "gap" ? `#/library/${d.id}/beschrijf` : `#/library/${d.id}`;

function FlowNode({ id, data, selected }: NodeProps<FNode>) {
  const act = useContext(Actions);
  const k = data.kind;
  const link = data.editable ? href(data) : null;
  const cls = `fe-node fe-${k}${data.side ? " fe-side" : ""}${data.readiness ? ` fe-${data.readiness}` : ""}${selected ? " fe-sel" : ""}`;
  return (
    <div className={cls}>
      {k === "decision" && <svg className="fe-dia" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,50 50,0 100,50 50,100" /></svg>}
      {selected && act.single && data.editable && !act.busy
        ? <input className="fe-input nodrag" aria-label="Naam" autoFocus defaultValue={data.label}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => { const t = e.currentTarget.value.trim(); if (t && t !== data.label) act.rename(id, t); }}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = data.label; e.currentTarget.blur(); } }} />
        : <span className="fe-label">{k === "stub" ? `↗ ${data.label}` : data.label}</span>}
      {data.editable && (
        <NodeToolbar isVisible={selected && act.single} position={Position.Right} offset={10} className="fe-toolbar">
          <button className="btn btn-quiet btn-sm" disabled={act.busy} onClick={() => act.remove(id)}>Verwijderen</button>
          {link && <a className="btn btn-quiet btn-sm" href={link}>{data.readiness === "gap" ? "Beschrijf" : "Open"}{k === "decision" ? " (beslisregel)" : ""}</a>}
        </NodeToolbar>)}
      {SIDES.map(([h, p]) => <Handle key={h} id={h} type="source" position={p} isConnectable={data.editable || k === "start" || k === "end"} />)}
    </div>);
}
const nodeTypes = { flow: FlowNode };
// Handvatten op alle vier de kanten (ConnectionMode.Loose: elk handvat is begin en eind). Een pijl kiest zelf de kanten
// die naar elkaar toe wijzen, op basis van waar de blokken staan.
const SIDES = [["t", Position.Top], ["r", Position.Right], ["b", Position.Bottom], ["l", Position.Left]] as const;
// Volgordepijl die je mag omhangen: begint bij Start of een taak (niet bij splits-/samenvoegbalk).
const seqEdge = (ns: GNode[], from: string, to: string) => {
  const k = (id: string) => ns.find((n) => n.id === id)?.kind;
  return (k(from) === "start" || k(from) === "task") && k(to) !== "fork" && k(to) !== "join";
};
function sides(a: FNode | undefined, b: FNode | undefined): { sourceHandle: string; targetHandle: string } {
  if (!a || !b) return { sourceHandle: "b", targetHandle: "t" };
  const c = (n: FNode) => ({ x: n.position.x + (n.width ?? 0) / 2, y: n.position.y + (n.height ?? 0) / 2 });
  const dx = c(b).x - c(a).x, dy = c(b).y - c(a).y;
  if (Math.abs(dy) >= Math.abs(dx) / 2) return dy >= 0 ? { sourceHandle: "b", targetHandle: "t" } : { sourceHandle: "t", targetHandle: "b" };
  return dx >= 0 ? { sourceHandle: "r", targetHandle: "l" } : { sourceHandle: "l", targetHandle: "r" };
}

// draft = nieuw proces tekenen (Capture): opslaan schrijft niets naar de kennisbank maar geeft het getekende schema aan
// onSubmit (dat er een importvoorstel van maakt). Zelfde editor, zelfde concept en dezelfde impactmelding.
export type Props = { id: string; items: FlowItem[]; noun: string; onChange: () => void; onDirty?: (dirty: boolean) => void;
  draft?: { onSubmit: (items: FlowItem[]) => Promise<void> } };
export default function FlowCanvas(p: Props) {
  return <ReactFlowProvider><Canvas {...p} /></ReactFlowProvider>;
}

function Canvas({ id, items: base, noun, onChange, onDirty, draft }: Props) {
  const rf = useReactFlow<FNode, FEdge>();
  const [nodes, setNodes] = useState<FNode[]>([]);
  const [edges, setEdges] = useState<FEdge[]>([]);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [relabel, setRelabel] = useState<{ decision: string; bid: string; label: string } | null>(null);
  const [adding, setAdding] = useState<{ kind: Kind; after: string | null; title: string } | null>(null);
  const [ops, setOps] = useState<Op[]>([]);
  const hist = useRef<{ past: Op[][]; future: Op[][]; ops: Op[]; clip: { kind: Kind; title: string }[] }>({ past: [], future: [], ops: [], clip: [] });
  const [sel, setSel] = useState<string[]>([]);
  const [mode, setMode] = useState<ArrowMode>("seq");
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
      if (window.confirm("Je hebt niet-opgeslagen wijzigingen in het schema. Weggooien en verlaten?")) { prev = location.hash; return; }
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
        return { id: n.id, type: "flow", position: own ? { x: it!.x!, y: it!.y! } : { x: n.x, y: n.y }, width: n.w, height: n.h, draggable: editable,
          selectable: editable, deletable: editable, data: { ...n, editable: editable || n.kind === "stub" } };
      }));
      setEdges(pl.edges.map((e) => ({ id: e.id, source: e.from, target: e.to, label: e.label, type: "smoothstep",
        className: e.dashed ? "fe-edge fe-dep" : "fe-edge", selectable: true, deletable: !!(e.branch || e.dep),
        reconnectable: e.branch || e.dep ? "target" : seqEdge(pl.nodes, e.from, e.to),
        markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 }, data: { g: e } })));
    }, () => live && setMsg({ text: "Het schema kon niet worden opgebouwd.", error: true }));
    return () => { live = false; };
  }, [graph, tick]);

  const save = async () => {
    setBusy(true); setMsg(null);
    const ids = new Map<string, string>();
    let done = 0;
    if (draft) {
      try { await draft.onSubmit(draftItems(base, ops)); reset(); }
      catch (e) { setMsg({ text: (e as Error).message || "Dat lukte niet.", error: true }); }
      finally { setBusy(false); setConfirming(false); }
      return;
    }
    try {
      for (const o of ops) { await execOp(o, id, ids); done++; }
      setMsg({ text: "Schema opgeslagen" });
    } catch (e) {
      setMsg({ text: `${(e as Error).message || "Dat lukte niet."} ${done} van ${ops.length} wijzigingen zijn opgeslagen; de rest niet.`, error: true });
    } finally { setBusy(false); setConfirming(false); reset(); onChange(); }
  };
  // Kanten van elke pijl volgen waar de blokken nu staan (ook tijdens slepen).
  const shown = useMemo(() => { const m = new Map(nodes.map((n) => [n.id, n]));
    return edges.map((e) => ({ ...e, ...sides(m.get(e.source), m.get(e.target)) })); }, [nodes, edges]);
  const ys = () => new Map(rf.getNodes().filter((n) => n.data.editable).map((n) => [n.id, n.position.y + (n.height ?? 0) / 2]));
  const gnode = (nid: string | null) => nodes.find((n) => n.id === nid)?.data;

  const onConnect = (c: Connection) => {
    const r = connect(gnode(c.source), gnode(c.target), items, mode);
    if ("error" in r) setMsg({ text: r.error, error: true }); else { const { text, ...op } = r; push(op as Op); setMsg({ text }); }
  };
  // Slepen (een of meer blokken): plek wordt bewaard; de volgorde volgt de hoogte waar het blok neerkomt.
  const onDragStop = (_: unknown, _n: FNode, dragged: FNode[]) => {
    let next = hist.current.ops;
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
    setMsg({ text: hist.current.clip.length ? `${hist.current.clip.length} gekopieerd (alleen naam en soort; inhoud niet)` : "Selecteer eerst iets om te kopiëren." });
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
    setMsg(null); commit(next); setTick((t) => t + 1);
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
    else if (own.length) setMsg({ text: "Deze pijl is de volgorde. Sleep het pijlpunt naar een ander blok om hem om te hangen.", error: true });
    return false;
  };

  const actions = useMemo(() => ({ busy, single: sel.length <= 1, rename: (nid: string, title: string) => push({ t: "rename", id: nid, title }),
    remove: (nid: string) => void rf.deleteElements({ nodes: [{ id: nid }] }) }), [busy, base, rf, sel.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const onReconnect = (old: FEdge, c: Connection) => {
    const g = old.data?.g, from = gnode(c.source), to = gnode(c.target);
    if (!g || !from || !to) return;
    if (!g.branch && !g.dep) {   // volgordepijl: pijlpunt omhangen = tussenvoegen; begin omhangen = doel komt na het nieuwe begin
      const r = c.source !== old.source ? connect(from, gnode(old.target), items, "seq", true) : connect(from, to, items, "seq", true);
      if ("error" in r) setMsg({ text: r.error, error: true }); else { const { text, ...op } = r; push(op as Op); setMsg({ text }); }
      return;
    }
    if (c.source !== old.source) { setMsg({ text: "Hang een tak of \"pas na\" alleen om aan de kant van het doel.", error: true }); return; }
    if (g.branch) {
      if (to.kind === "end") push({ t: "rebranch", decision: g.branch.decision, bid: g.branch.id, kind: "end", target_id: null, end_label: to.label });
      else if (to.kind === "task" || to.kind === "decision") push({ t: "rebranch", decision: g.branch.decision, bid: g.branch.id, kind: "node", target_id: to.id, end_label: null });
      else setMsg({ text: "Een tak gaat naar een taak, beslispunt of einde.", error: true });
    } else if (g.dep) {
      const r = connect(from, to, items, "dep");
      if ("error" in r) { setMsg({ text: r.error, error: true }); return; }
      push({ t: "undep", node: g.dep.node, did: g.dep.id }); const { text: _t, ...op } = r; push(op as Op);
    }
  };

  const start = (kind: Kind, after: string | null) => setAdding({ kind, after, title: "" });
  const onDrop = (e: DragEvent) => {
    const kind = e.dataTransfer.getData(DND) as Kind;
    if (kind !== "task" && kind !== "decision") return;
    e.preventDefault();
    const pos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    start(kind, afterAt(items, ys(), pos.y));
  };
  const add = () => {
    if (!adding || !adding.title.trim()) return;
    push({ t: "add", id: tmpId(), kind: adding.kind, title: adding.title.trim(), after: adding.after });
    setAdding(null);
  };
  const label = (k: Kind) => (k === "decision" ? "Beslispunt" : `${noun.charAt(0).toUpperCase()}${noun.slice(1)}`);
  const chip = (k: Kind) => (
    <button key={k} className={`btn btn-secondary btn-sm fe-chip fe-chip-${k}`} draggable disabled={busy}
      onDragStart={(e) => { e.dataTransfer.setData(DND, k); e.dataTransfer.effectAllowed = "move"; }}
      onClick={() => start(k, items[items.length - 1]?.id ?? null)}>+ {label(k)}</button>);

  return (
    <Actions.Provider value={actions}>
    <div className="fe" onKeyDown={keys}>
      <div className="fe-bar row">
        <span className="muted">Sleep naar het schema:</span>
        {chip("task")}{chip("decision")}
        <span className="fe-sep" />
        <span className="muted">Nieuwe pijl:</span>
        <span className="fe-seg" role="group" aria-label="Soort pijl">
          <button className={`btn btn-sm ${mode === "seq" ? "btn-secondary" : "btn-quiet"}`} aria-pressed={mode === "seq"} onClick={() => setMode("seq")}>Volgende stap</button>
          <button className={`btn btn-sm ${mode === "dep" ? "btn-secondary" : "btn-quiet"}`} aria-pressed={mode === "dep"} onClick={() => setMode("dep")}>Pas na</button>
        </span>
        <span className="fe-sep" />
        <button className="btn btn-quiet btn-sm" disabled={busy || !hist.current.past.length} onClick={undo} title="Ctrl+Z">Ongedaan</button>
        <button className="btn btn-quiet btn-sm" disabled={busy || !hist.current.future.length} onClick={redo} title="Ctrl+Shift+Z">Opnieuw</button>
        <button className="btn btn-quiet btn-sm" disabled={busy || !sel.length} onClick={copy} title="Ctrl+C">Kopieer</button>
        <button className="btn btn-quiet btn-sm" disabled={busy || !hist.current.clip.length} onClick={paste} title="Ctrl+V">Plak</button>
        {sel.length > 1 && <button className="btn btn-quiet btn-sm" disabled={busy} onClick={removeSel}>Verwijder selectie ({sel.length})</button>}
        <button className="btn btn-quiet btn-sm" disabled={busy} onClick={arrange}>Automatisch ordenen</button>
        <span className="muted fe-help">Trek een pijl vanaf een punt aan elke kant van een blok naar een ander blok: dat blok komt direct erna; een tweede pijl uit hetzelfde blok laat het tegelijk starten; vanaf een beslispunt wordt het een tak. Sleep een pijlpunt naar een ander blok om de pijl om te hangen. Versleep een onderdeel waarheen je wilt: de plek wordt bewaard en de volgorde volgt de hoogte. Shift+slepen selecteert meerdere. Klik op een onderdeel om de naam te wijzigen; verwijderen kan met de knop of Delete. Dubbelklik op een tak om hem een naam te geven. Niets wordt bewaard tot je op Opslaan klikt.</span>
      </div>
      {adding && (
        <form className="fe-panel row" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <label className="field"><span>{label(adding.kind)}: naam</span>
            <input className="input" autoFocus value={adding.title} onChange={(e) => setAdding({ ...adding, title: e.target.value })} /></label>
          <span className="muted">{adding.after ? `na "${gnode(adding.after)?.label ?? ""}"` : "vooraan"}</span>
          <button className="btn btn-primary btn-sm" disabled={!adding.title.trim()}>Toevoegen</button>
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => setAdding(null)}>Annuleren</button>
        </form>)}
      {dirty && !confirming && (
        <div className="fe-panel row" role="status">
          <span><strong>{ops.length} {ops.length === 1 ? "wijziging" : "wijzigingen"}</strong> in concept, nog niet opgeslagen.</span>
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => setConfirming(true)}>{draft ? "Indienen als voorstel…" : "Opslaan…"}</button>
          <button className="btn btn-quiet btn-sm" disabled={busy} onClick={() => commit([])}>Wijzigingen weggooien</button>
        </div>)}
      {relabel && (
        <form className="fe-panel row" onSubmit={(e) => { e.preventDefault(); if (relabel.label.trim()) { push({ t: "rebranch", decision: relabel.decision, bid: relabel.bid, label: relabel.label.trim() }); setRelabel(null); } }}>
          <label className="field"><span>Naam van de tak</span>
            <input className="input" autoFocus value={relabel.label} onChange={(e) => setRelabel({ ...relabel, label: e.target.value })} /></label>
          <button className="btn btn-primary btn-sm" disabled={!relabel.label.trim()}>Wijzigen</button>
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => setRelabel(null)}>Annuleren</button>
        </form>)}
      {confirming && (() => { const im = impact(base, ops); return (
        <div className="fe-panel" role="alertdialog" aria-label="Opslaan bevestigen">
          <p><strong>{draft ? "Dit proces wordt als voorstel ingediend:" : "Dit heeft impact op de kennisbank:"}</strong></p>
          <ul>{im.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
          <p>{draft ? "De eigenaar van de afdeling beoordeelt het voordat het in de kennisbank komt." : `${im.severe ? "Hier zit inhoud of een ander proces tussen. " : ""}Weet je het zeker?`}</p>
          <div className="row">
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void save()}>{draft ? "Indienen" : "Opslaan"}</button>
            <button className="btn btn-quiet btn-sm" disabled={busy} onClick={() => setConfirming(false)}>Annuleren</button>
          </div>
        </div>); })()}
      {msg && <p className={msg.error ? "fe-msg fe-err" : "fe-msg muted"} role="status">{msg.text}</p>}
      <div className="fe-canvas" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }} onDrop={onDrop}>
        <ReactFlow<FNode, FEdge> nodes={nodes} edges={shown} nodeTypes={nodeTypes} connectionMode={ConnectionMode.Loose}
          // Verwijderen loopt via onBeforeDelete (altijd false), dus hier alleen positie, maat en selectie.
          onNodesChange={(ch) => setNodes((ns) => ch.applyTo(ns))} onEdgesChange={(ch) => setEdges((es) => ch.applyTo(es))}
          onConnect={onConnect} onReconnect={onReconnect}
          onEdgeDoubleClick={(_, e) => { const b = e.data?.g.branch; const cur = b && items.find((i) => i.id === b.decision)?.branches.find((x) => x.id === b.id); if (b && cur) setRelabel({ decision: b.decision, bid: b.id, label: cur.label }); }} onNodeDragStop={onDragStop} onBeforeDelete={onBeforeDelete}
          snapToGrid snapGrid={[16, 16]} onSelectionChange={({ nodes: ns }) => setSel(ns.map((n) => n.id))}
          nodesConnectable={!busy} nodesDraggable={!busy} connectionRadius={48} deleteKeyCode={["Backspace", "Delete"]} fitView minZoom={0.3} maxZoom={1.5}
          proOptions={{ hideAttribution: true }}>
          <Background gap={16} size={1} />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable />
        </ReactFlow>
      </div>
    </div>
    </Actions.Provider>);
}
