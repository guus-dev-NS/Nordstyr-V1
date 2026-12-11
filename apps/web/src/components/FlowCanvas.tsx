// Schema bewerken met slepen (alleen desktop). React Flow (@xyflow/react, MIT) doet canvas, slepen, pijlen trekken en
// selecteren; plaatsing blijft elkjs (flowLayout.ts) en de bron blijft de volgorde in de flow-API. Wijzigingen zijn een
// concept (flowEdit.ts: lijst Op's, lokaal toegepast); pas bij "Opslaan" en na de impactmelding gaan ze als bestaande
// API-aanroepen naar de server, in volgorde (niet atomair: bij een fout stopt het en laadt de lijst opnieuw). Posities worden niet
// bewaard. Geladen pas als iemand "Bewerk schema" opent. React Flow-logo verborgen (proOptions.hideAttribution).
import { Background, Controls, Handle, NodeToolbar, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type Edge, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/style.css";
import { createContext, useContext, useEffect, useMemo, useState, type DragEvent } from "react";
import { api, type FlowItem } from "../api";
import { buildGraph, type GEdge, type GNode } from "./flowGraph";
import { addOp, afterAt, connect, draftItems, execOp, impact, prevOf, tmpId, type Op } from "./flowEdit";
import { layout } from "./flowLayout";

type Data = GNode & { lines: string[]; editable: boolean };
type FNode = Node<Data, "flow">;
type FEdge = Edge<{ g: GEdge }>;
type Kind = "task" | "decision";
const DND = "application/x-nordstyr-flow";

const Actions = createContext<{ rename: (id: string, title: string) => void; remove: (id: string) => void; busy: boolean }>(
  { rename: () => {}, remove: () => {}, busy: false });
const href = (d: Data) => d.id.startsWith("new:") ? null : d.readiness === "gap" ? `#/library/${d.id}/beschrijf` : `#/library/${d.id}`;

function FlowNode({ id, data, selected }: NodeProps<FNode>) {
  const act = useContext(Actions);
  const k = data.kind;
  const link = data.editable ? href(data) : null;
  const cls = `fe-node fe-${k}${data.side ? " fe-side" : ""}${data.readiness ? ` fe-${data.readiness}` : ""}${selected ? " fe-sel" : ""}`;
  return (
    <div className={cls}>
      {k !== "start" && <Handle type="target" position={Position.Top} isConnectable={data.editable || k === "end"} />}
      {k === "decision" && <svg className="fe-dia" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,50 50,0 100,50 50,100" /></svg>}
      {selected && data.editable && !act.busy
        ? <input className="fe-input nodrag" aria-label="Naam" autoFocus defaultValue={data.label}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => { const t = e.currentTarget.value.trim(); if (t && t !== data.label) act.rename(id, t); }}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = data.label; e.currentTarget.blur(); } }} />
        : <span className="fe-label">{k === "stub" ? `↗ ${data.label}` : data.label}</span>}
      {data.editable && (
        <NodeToolbar isVisible={selected} position={Position.Right} offset={10} className="fe-toolbar">
          <button className="btn btn-quiet btn-sm" disabled={act.busy} onClick={() => act.remove(id)}>Verwijderen</button>
          {link && <a className="btn btn-quiet btn-sm" href={link}>{data.readiness === "gap" ? "Beschrijf" : "Open"}{k === "decision" ? " (beslisregel)" : ""}</a>}
        </NodeToolbar>)}
      {k !== "end" && <Handle type="source" position={Position.Bottom} isConnectable={data.editable} />}
    </div>);
}
const nodeTypes = { flow: FlowNode };

export type Props = { id: string; items: FlowItem[]; noun: "taak" | "stap"; onChange: () => void; onDirty?: (dirty: boolean) => void };
export default function FlowCanvas(p: Props) {
  return <ReactFlowProvider><Canvas {...p} /></ReactFlowProvider>;
}

function Canvas({ id, items: base, noun, onChange, onDirty }: Props) {
  const rf = useReactFlow<FNode, FEdge>();
  const [nodes, setNodes] = useState<FNode[]>([]);
  const [edges, setEdges] = useState<FEdge[]>([]);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [adding, setAdding] = useState<{ kind: Kind; after: string | null; title: string } | null>(null);
  const [ops, setOps] = useState<Op[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [tick, setTick] = useState(0);   // opnieuw plaatsen, ook als het concept niet veranderde
  const [busy, setBusy] = useState(false);
  const items = useMemo(() => draftItems(base, ops), [base, ops]);
  const graph = useMemo(() => buildGraph(items), [items]);
  const dirty = ops.length > 0;
  const push = (o: Op) => { setMsg(null); setOps((cur) => addOp(base, cur, o)); };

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

  useEffect(() => {
    let live = true;
    layout(graph).then((pl) => {
      if (!live) return;
      setNodes(pl.nodes.map((n) => {
        const editable = n.kind === "task" || n.kind === "decision";
        return { id: n.id, type: "flow", position: { x: n.x, y: n.y }, width: n.w, height: n.h, draggable: editable,
          selectable: editable, deletable: editable, data: { ...n, editable: editable || n.kind === "stub" } };
      }));
      setEdges(pl.edges.map((e) => ({ id: e.id, source: e.from, target: e.to, label: e.label, type: "smoothstep",
        className: e.dashed ? "fe-edge fe-dep" : "fe-edge", selectable: !!(e.branch || e.dep), deletable: !!(e.branch || e.dep),
        markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 }, data: { g: e } })));
    }, () => live && setMsg({ text: "Het schema kon niet worden opgebouwd.", error: true }));
    return () => { live = false; };
  }, [graph, tick]);

  const save = async () => {
    setBusy(true); setMsg(null);
    const ids = new Map<string, string>();
    let done = 0;
    try {
      for (const o of ops) { await execOp(o, id, ids); done++; }
      setMsg({ text: "Schema opgeslagen" });
    } catch (e) {
      setMsg({ text: `${(e as Error).message || "Dat lukte niet."} ${done} van ${ops.length} wijzigingen zijn opgeslagen; de rest niet.`, error: true });
    } finally { setBusy(false); setConfirming(false); setOps([]); onChange(); }
  };
  const ys = () => new Map(rf.getNodes().filter((n) => n.data.editable).map((n) => [n.id, n.position.y + (n.height ?? 0) / 2]));
  const gnode = (nid: string | null) => nodes.find((n) => n.id === nid)?.data;

  const onConnect = (c: Connection) => {
    const r = connect(gnode(c.source), gnode(c.target), items);
    if ("error" in r) setMsg({ text: r.error, error: true }); else { const { text: _t, ...op } = r; push(op as Op); }
  };
  const onDragStop = (_: unknown, n: FNode) => {
    const after = afterAt(items, ys(), n.position.y + (n.height ?? 0) / 2, n.id);
    if (after === prevOf(items, n.id)) { setTick((t) => t + 1); return; }   // zelfde plek: terug naar de geplaatste positie
    push({ t: "move", id: n.id, after });
  };
  // Verwijderen: alles komt in het concept; React Flow verwijdert zelf niets.
  const onBeforeDelete = async ({ nodes: ns, edges: es }: { nodes: FNode[]; edges: FEdge[] }) => {
    const own = es.filter((e) => !ns.some((n) => n.id === e.source || n.id === e.target));
    let next = ops, any = false;
    for (const e of own) {
      const g = e.data?.g;
      const o: Op | null = g?.branch ? { t: "unbranch", decision: g.branch.decision, bid: g.branch.id }
        : g?.dep ? { t: "undep", node: g.dep.node, did: g.dep.id } : null;
      if (o) { next = addOp(base, next, o); any = true; }
    }
    for (const n of ns) { next = addOp(base, next, { t: "remove", id: n.id }); any = true; }
    if (any) { setMsg(null); setOps(next); }
    else if (own.length) setMsg({ text: "Deze pijl volgt uit de volgorde. Versleep een onderdeel om hem te veranderen.", error: true });
    return false;
  };

  const actions = useMemo(() => ({ busy, rename: (nid: string, title: string) => push({ t: "rename", id: nid, title }),
    remove: (nid: string) => void rf.deleteElements({ nodes: [{ id: nid }] }) }), [busy, base, rf]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const label = (k: Kind) => (k === "decision" ? "Beslispunt" : noun === "taak" ? "Taak" : "Stap");
  const chip = (k: Kind) => (
    <button key={k} className={`btn btn-secondary btn-sm fe-chip fe-chip-${k}`} draggable disabled={busy}
      onDragStart={(e) => { e.dataTransfer.setData(DND, k); e.dataTransfer.effectAllowed = "move"; }}
      onClick={() => start(k, items[items.length - 1]?.id ?? null)}>+ {label(k)}</button>);

  return (
    <Actions.Provider value={actions}>
    <div className="fe">
      <div className="fe-bar row">
        <span className="muted">Sleep naar het schema:</span>
        {chip("task")}{chip("decision")}
        <span className="muted fe-help">Trek een pijl vanaf de punt onder een onderdeel: van een beslispunt wordt het een tak, anders "pas na". Versleep een onderdeel omhoog of omlaag om de volgorde te veranderen. Klik op een onderdeel om de naam te wijzigen; verwijderen kan met de knop of Delete. Niets wordt bewaard tot je op Opslaan klikt.</span>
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
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => setConfirming(true)}>Opslaan…</button>
          <button className="btn btn-quiet btn-sm" disabled={busy} onClick={() => setOps([])}>Wijzigingen weggooien</button>
        </div>)}
      {confirming && (() => { const im = impact(base, ops); return (
        <div className="fe-panel" role="alertdialog" aria-label="Opslaan bevestigen">
          <p><strong>Dit heeft impact op de bibliotheek:</strong></p>
          <ul>{im.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
          <p>{im.severe ? "Hier zit inhoud of een ander proces tussen. " : ""}Weet je het zeker?</p>
          <div className="row">
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void save()}>Opslaan</button>
            <button className="btn btn-quiet btn-sm" disabled={busy} onClick={() => setConfirming(false)}>Annuleren</button>
          </div>
        </div>); })()}
      {msg && <p className={msg.error ? "fe-msg fe-err" : "fe-msg muted"} role="status">{msg.text}</p>}
      <div className="fe-canvas" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }} onDrop={onDrop}>
        <ReactFlow<FNode, FEdge> nodes={nodes} edges={edges} nodeTypes={nodeTypes}
          // Verwijderen loopt via onBeforeDelete (altijd false), dus hier alleen positie, maat en selectie.
          onNodesChange={(ch) => setNodes((ns) => ch.applyTo(ns))} onEdgesChange={(ch) => setEdges((es) => ch.applyTo(es))}
          onConnect={onConnect} onNodeDragStop={onDragStop} onBeforeDelete={onBeforeDelete}
          nodesConnectable={!busy} nodesDraggable={!busy} connectionRadius={48} deleteKeyCode={["Backspace", "Delete"]} fitView minZoom={0.3} maxZoom={1.5}
          proOptions={{ hideAttribution: true }}>
          <Background gap={16} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </div>
    </Actions.Provider>);
}
