// Schema bewerken met slepen (alleen desktop). React Flow (@xyflow/react, MIT) doet canvas, slepen, pijlen trekken en
// selecteren; plaatsing blijft elkjs (flowLayout.ts) en de bron blijft de volgorde in de flow-API: elke handeling is één
// API-aanroep (flowEdit.ts), daarna laadt de lijst opnieuw en wordt het schema opnieuw geplaatst. Posities worden niet
// bewaard. Geladen pas als iemand "Bewerk schema" opent. React Flow-logo verborgen (proOptions.hideAttribution).
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type Edge, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/style.css";
import { useEffect, useMemo, useState, type DragEvent } from "react";
import { api, type FlowItem } from "../api";
import { buildGraph, type GEdge, type GNode } from "./flowGraph";
import { afterAt, connect, prevOf, type Call } from "./flowEdit";
import { layout } from "./flowLayout";

type Data = GNode & { lines: string[]; editable: boolean };
type FNode = Node<Data, "flow">;
type FEdge = Edge<{ g: GEdge }>;
type Kind = "task" | "decision";
const DND = "application/x-nordstyr-flow";

function FlowNode({ data, selected }: NodeProps<FNode>) {
  const k = data.kind;
  const cls = `fe-node fe-${k}${data.side ? " fe-side" : ""}${data.readiness ? ` fe-${data.readiness}` : ""}${selected ? " fe-sel" : ""}`;
  return (
    <div className={cls}>
      {k !== "start" && <Handle type="target" position={Position.Top} isConnectable={data.editable || k === "end"} />}
      {k === "decision" && <svg className="fe-dia" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,50 50,0 100,50 50,100" /></svg>}
      <span className="fe-label">{k === "stub" ? `↗ ${data.label}` : data.label}</span>
      {k !== "end" && <Handle type="source" position={Position.Bottom} isConnectable={data.editable} />}
    </div>);
}
const nodeTypes = { flow: FlowNode };

export type Props = { id: string; items: FlowItem[]; noun: "taak" | "stap"; onChange: () => void };
export default function FlowCanvas(p: Props) {
  return <ReactFlowProvider><Canvas {...p} /></ReactFlowProvider>;
}

function Canvas({ id, items, noun, onChange }: Props) {
  const rf = useReactFlow<FNode, FEdge>();
  const [nodes, setNodes] = useState<FNode[]>([]);
  const [edges, setEdges] = useState<FEdge[]>([]);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [adding, setAdding] = useState<{ kind: Kind; after: string | null; title: string } | null>(null);
  const [removing, setRemoving] = useState<FNode | null>(null);
  const [busy, setBusy] = useState(false);
  const graph = useMemo(() => buildGraph(items), [items]);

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
  }, [graph]);

  const run = async (calls: (Call | (() => Promise<unknown>))[], text: string) => {
    setBusy(true); setMsg(null);
    try {
      for (const c of calls) await (typeof c === "function" ? c() : api(c.url, { method: c.method, body: c.body }));
      setMsg({ text });
    } catch (e) { setMsg({ text: (e as Error).message || "Dat lukte niet.", error: true }); }
    finally { setBusy(false); onChange(); }
  };
  const ys = () => new Map(rf.getNodes().filter((n) => n.data.editable).map((n) => [n.id, n.position.y + (n.height ?? 0) / 2]));
  const gnode = (nid: string | null) => nodes.find((n) => n.id === nid)?.data;

  const onConnect = (c: Connection) => {
    const r = connect(gnode(c.source), gnode(c.target), items);
    if ("error" in r) setMsg({ text: r.error, error: true }); else void run([r], r.text);
  };
  const onDragStop = (_: unknown, n: FNode) => {
    const after = afterAt(items, ys(), n.position.y + (n.height ?? 0) / 2, n.id);
    if (after === prevOf(items, n.id)) { onChange(); return; }   // zelfde plek: terug naar de geplaatste positie
    void run([{ url: `/v1/library/nodes/${n.id}/flow`, method: "PATCH", body: { after }, text: "" }], "Volgorde gewijzigd");
  };
  // Verwijderen: pijlen direct (tak of "pas na"), een onderdeel pas na bevestiging. React Flow verwijdert zelf niets.
  const onBeforeDelete = async ({ nodes: ns, edges: es }: { nodes: FNode[]; edges: FEdge[] }) => {
    const own = es.filter((e) => !ns.some((n) => n.id === e.source || n.id === e.target));
    const calls = own.flatMap((e): Call[] => {
      const g = e.data?.g;
      if (g?.branch) return [{ url: `/v1/library/nodes/${g.branch.decision}/branches/${g.branch.id}`, method: "DELETE", text: "" }];
      if (g?.dep) return [{ url: `/v1/library/nodes/${g.dep.node}/dependencies/${g.dep.id}`, method: "DELETE", text: "" }];
      return [];
    });
    if (calls.length) void run(calls, calls.length > 1 ? "Pijlen verwijderd" : "Pijl verwijderd");
    else if (own.length) setMsg({ text: "Deze pijl volgt uit de volgorde. Versleep een onderdeel om hem te veranderen.", error: true });
    if (ns[0]) setRemoving(ns[0]);
    return false;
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
    const { kind, after, title } = adding;
    setAdding(null);
    void run([async () => {
      const n = await api<{ id: string }>("/v1/library/nodes", { method: "POST", body: { parent_id: id, title: title.trim() } });
      const url = `/v1/library/nodes/${n.id}`;
      await api(`${url}/flow`, { method: "PATCH", body: { after, ...(kind === "decision" ? { flow_kind: "decision" } : {}) } });
      if (kind === "decision") {   // zoals in de lijst: Ja gaat door, Nee eindigt
        await api(`${url}/branches`, { method: "POST", body: { label: "Ja", kind: "next" } });
        await api(`${url}/branches`, { method: "POST", body: { label: "Nee", kind: "end", end_label: "Einde" } });
      }
    }], kind === "decision" ? "Beslispunt toegevoegd" : `${noun === "taak" ? "Taak" : "Stap"} toegevoegd`);
  };
  const remove = () => {
    const n = removing!;
    setRemoving(null);
    void run([{ url: `/v1/library/nodes/${n.id}`, method: "DELETE", text: "" }], `"${n.data.label}" verwijderd`);
  };
  const label = (k: Kind) => (k === "decision" ? "Beslispunt" : noun === "taak" ? "Taak" : "Stap");
  const chip = (k: Kind) => (
    <button key={k} className={`btn btn-secondary btn-sm fe-chip fe-chip-${k}`} draggable disabled={busy}
      onDragStart={(e) => { e.dataTransfer.setData(DND, k); e.dataTransfer.effectAllowed = "move"; }}
      onClick={() => start(k, items[items.length - 1]?.id ?? null)}>+ {label(k)}</button>);

  return (
    <div className="fe">
      <div className="fe-bar row">
        <span className="muted">Sleep naar het schema:</span>
        {chip("task")}{chip("decision")}
        <span className="muted fe-help">Trek een pijl vanaf de punt onder een onderdeel: van een beslispunt wordt het een tak, anders "pas na". Versleep een onderdeel omhoog of omlaag om de volgorde te veranderen. Selecteer en druk Delete om te verwijderen.</span>
      </div>
      {adding && (
        <form className="fe-panel row" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <label className="field"><span>{label(adding.kind)}: naam</span>
            <input className="input" autoFocus value={adding.title} onChange={(e) => setAdding({ ...adding, title: e.target.value })} /></label>
          <span className="muted">{adding.after ? `na "${gnode(adding.after)?.label ?? ""}"` : "vooraan"}</span>
          <button className="btn btn-primary btn-sm" disabled={!adding.title.trim()}>Toevoegen</button>
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => setAdding(null)}>Annuleren</button>
        </form>)}
      {removing && (
        <div className="fe-panel row" role="alertdialog" aria-label="Verwijderen bevestigen">
          <span>"{removing.data.label}" verwijderen, met alles wat eronder staat?</span>
          <button className="btn btn-primary btn-sm" onClick={remove}>Verwijderen</button>
          <button className="btn btn-quiet btn-sm" onClick={() => setRemoving(null)}>Annuleren</button>
        </div>)}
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
    </div>);
}
