// Processchema: afgeleid uit de volgorde, nooit getekend. Eigen SVG in de stijl van prototype v18 (flowSVG),
// van boven naar beneden. Elke knoop is klikbaar: klaar opent het onderdeel (een taak toont daar zijn stappenschema),
// wacht opent het voorstel, gat opent "Beschrijf deze taak", een verwijzing opent het onderdeel elders.
import { useEffect, useState } from "react";
import { api, type FlowItem } from "../api";
import { N, useT } from "../i18n";
import { go } from "../router";
import { buildGraph } from "./flowGraph";
import { applyLook, layout, type Placed } from "./flowLayout";

const BADGE = { ready: ["sb-ready", "✓"], waiting: ["sb-wait", "…"], gap: ["sb-gap", "!"] } as const;
const STATE = { ready: N("klaar voor AI"), waiting: N("wacht op goedkeuring"), gap: N("nog niet beschreven") } as const;
type PNode = Placed["nodes"][number];

/** preview: schema van een importvoorstel; de onderdelen bestaan nog niet, dus geen links. */
export default function ProcessFlow({ items, title, noun, preview = false }: { items: FlowItem[]; title: string; noun: string; preview?: boolean }) {
  const t = useT();
  const [placed, setPlaced] = useState<Placed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<PNode | null>(null);   // pop-up met eigenaar en uitvoerder
  useEffect(() => {
    let live = true;
    layout(buildGraph(items)).then((p) => {
      if (!live) return;
      const own = new Map(items.filter((i) => i.x != null && i.y != null).map((i) => [i.id, { x: i.x!, y: i.y! }]));
      setPlaced(applyLook(p, own));
    }, () => { if (live) setError(t("Het schema kon niet worden opgebouwd.")); });
    return () => { live = false; };
  }, [items]);
  if (error) return <p className="muted">{error}</p>;
  if (!placed) return <p className="muted" role="status">{t("Schema laden…")}</p>;
  if (!items.length) return null;

  // Wacht: open het voorstel als je dat mag beoordelen, anders het onderdeel zelf.
  const openWaiting = async (id: string) => {
    try {
      const list = await api<{ node_id: string; version: number }[]>("/v1/proposals");
      const p = list.find((x) => x.node_id === id);
      go(p ? `proposals/${id}/${p.version}` : `library/${id}`);
    } catch { go(`library/${id}`); }
  };
  const href = (n: PNode) => n.kind === "stub" || n.readiness !== "gap" ? `#/library/${n.ref}` : `#/library/${n.ref}/beschrijf`;
  const name = (n: PNode) => n.kind === "stub" ? t("Pas na: {name} openen", { name: n.label })
    : `${n.kind === "decision" ? t("Beslispunt") : `${noun.charAt(0).toUpperCase()}${noun.slice(1)}`} ${n.label}${n.side ? `, ${t("zijtak")}` : ""}${n.readiness ? `, ${t(STATE[n.readiness])}` : ""}`
      + (n.who ? `, ${n.who.tip}` : "") + (n.readiness === "gap" ? `: ${t("beschrijf deze {noun}", { noun })}` : n.readiness === "waiting" ? `: ${t("voorstel openen")}` : `: ${t("openen")}`);

  const shape = (n: PNode) => {
    const cx = n.x + n.w / 2, w = n.kind === "task" && n.who, cy = n.y + n.h / 2 - (w ? 8 : 0);
    if (n.kind === "fork" || n.kind === "join") return <rect className="n-bar" x={n.x} y={n.y} width={n.w} height={n.h} rx={3} />;
    const cls = n.kind === "start" || n.kind === "end" ? "n-term" : n.kind === "stub" ? "n-stub"
      : n.kind === "decision" && !n.readiness ? "n-dec" : n.readiness === "ready" ? "n-st-ready" : n.readiness === "waiting" ? "n-st-wait" : n.readiness === "gap" ? "n-st-gap" : "n-step";
    const body = n.kind === "decision"
      ? <polygon className={cls} points={`${n.x},${cy} ${cx},${n.y} ${n.x + n.w},${cy} ${cx},${n.y + n.h}`} />
      : <rect className={cls} x={n.x} y={n.y} width={n.w} height={n.h} rx={n.kind === "start" || n.kind === "end" ? n.h / 2 : 8} />;
    const lines = n.kind === "stub" ? [`↗ ${n.lines[0] ?? ""}`, ...n.lines.slice(1)] : n.lines;
    const b = n.readiness ? BADGE[n.readiness] : null;
    const bx = n.kind === "decision" ? cx + n.w / 4 : n.x + n.w - 14;
    const by = n.kind === "decision" ? n.y + n.h / 4 + 4 : n.y + 14;
    return (
      <>
        {body}
        {w && <text textAnchor="middle" className={`t-who${n.who!.ai ? " t-who-ai" : ""}`} x={cx} y={n.y + n.h - 9}>{n.who!.text}</text>}
        {n.side && <text className="t-lane" x={n.x + 4} y={n.y - 4}>{t("zijtak")}</text>}
        <text textAnchor="middle" className={n.readiness === "gap" ? "t-ghost" : n.kind === "stub" ? "t-stub" : n.kind === "start" || n.kind === "end" ? "t-term" : undefined}>
          {lines.map((l, i) => <tspan key={i} x={cx} y={cy + (i - (lines.length - 1) / 2) * 16 + 5}>{n.kind === "start" || n.kind === "end" ? t(l) : l}</tspan>)}
        </text>
        {b && <><circle className={b[0]} cx={bx} cy={by} r={8} /><text className="bdg" textAnchor="middle" x={bx} y={by + 4}>{b[1]}</text></>}
      </>);
  };

  return (
    <div className="pflow">
      <div className="pflow-scroll">
        <svg viewBox={`0 0 ${placed.width} ${placed.height}`} width={placed.width} height={placed.height}
          style={{ minWidth: Math.min(placed.width, Math.max(300, placed.width * 0.75)) }} role="group" aria-label={t("Schema {title}", { title })}>
          <defs>
            <marker id="pflow-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path className="arr" d="M0 1L9 5L0 9z" /></marker>
          </defs>
          {placed.edges.map((e) => e.points.length > 1 && (
            <g key={e.id}>
              <path className={`edge${e.dashed ? " edge-dep" : ""}`} d={`M${e.points.map((p) => p.join(" ")).join("L")}`} markerEnd="url(#pflow-arr)" />
              {e.label && e.lx !== undefined && <text className="el" x={e.lx} y={e.ly}>{t(e.label)}</text>}
            </g>))}
          {placed.nodes.map((n) => n.ref && !preview
            ? <a key={n.id} href={href(n)} aria-label={name(n)} data-node={n.id}
                onMouseEnter={() => setHover(n)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(n)} onBlur={() => setHover(null)}
                onClick={n.readiness === "waiting" ? (ev) => { ev.preventDefault(); void openWaiting(n.ref!); } : undefined}>{shape(n)}</a>
            : <g key={n.id} aria-hidden="true" onMouseEnter={() => setHover(n)} onMouseLeave={() => setHover(null)}>{shape(n)}</g>)}
        </svg>
        {hover?.who && <div className="flow-pop" role="tooltip" style={{ left: hover.x + hover.w / 2, top: hover.y + hover.h }}>
          {hover.who.rows.map(([k, v]) => <div key={k}><span className="muted">{k}</span> {v}</div>)}</div>}
      </div>
      <div className="legend muted">
        {preview ? <>
          <span><i className="sw sw-wait" />{t("voorstel: nog niets goedgekeurd")}</span>
          <span><i className="sw sw-gap" />! {t("geen beschrijving")}</span>
        </> : <>
          <span><i className="sw sw-ready" />✓ {t("klaar voor AI")}</span>
          <span><i className="sw sw-wait" />… {t("wacht op goedkeuring")}</span>
          <span><i className="sw sw-gap" />! {t("nog niet beschreven")}</span>
        </>}
        <span><i className="sw sw-dep" />{t("pas na")}</span>
        <span>{t("AI: uitgevoerd door een AI-agent")}</span>
      </div>
    </div>);
}
