// Van volgorde naar schema: zet de lijst (taken of stappen) om in knopen en pijlen. Puur en los te testen;
// de plaatsing doet elkjs (flowLayout.ts), het tekenen ProcessFlow.tsx.
// Regels: hoofdlijn volgt de volgorde; "tegelijk" vormt een groep tussen splits- en samenvoegbalk;
// een beslispunt gaat alleen verder via zijn takken; een zijtak hangt aan de takken die ernaar wijzen en sluit daarna
// weer aan op de volgende; "pas na" is een stippelpijl, van buiten dit proces een verwijzing. Wat de API niet levert
// (onzichtbaar, 404-regel) bestaat hier niet: een tak naar een onzichtbaar onderdeel wordt weggelaten.
import type { FlowItem, FlowLook } from "../api";

export type GNode = { id: string; kind: "start" | "end" | "task" | "decision" | "fork" | "join" | "stub"; label: string;
  readiness?: FlowItem["readiness"]; side?: boolean; ref?: string; who?: Who };
/** Wie bij een taak hoort (besluit Guus 11 dec 2026): uitvoerder (collega of AI-agent), anders de eigenaar. */
import { tr } from "../i18n";
export type Who = { text: string; ai: boolean; tip: string; rows: [string, string][] };
export function who(it: FlowItem): Who | undefined {
  const o = it.people?.owner, p = it.people?.performer;
  if (!o && !p) return undefined;
  const rows: [string, string][] = [[tr("Eigenaar"), o ? `${o.name ?? tr("onbekend")}${o.via ? ` (${tr("via {via}", { via: o.via })})` : ""}` : tr("niet ingesteld")],
    [tr("Uitvoerder"), p ? `${p.name ?? tr("onbekend")}${p.kind === "agent" ? ` · ${tr("AI-agent")}` : ""}${p.via ? ` (${tr("via {via}", { via: p.via })})` : ""}` : tr("niet ingesteld")]];
  const tip = rows.map(([k, v]) => `${k}: ${v}`).join(" · ");
  const short = (t: string | null) => { const v = t ?? tr("onbekend"); return v.length > 22 ? `${v.slice(0, 21)}…` : v; };
  return p ? { text: `${p.kind === "agent" ? "AI" : tr("door")}: ${short(p.name)}`, ai: p.kind === "agent", tip, rows }
    : { text: tr("eigenaar: {name}", { name: short(o!.name) }), ai: false, tip, rows };
}
/** branch/dep: welke rij in de flow-API deze pijl is (voor de editor: verwijderen). Overige pijlen volgen uit de volgorde;
 * owner = het onderdeel waar zo'n volgordepijl uit komt (daar staat zijn uiterlijk). look = opgeslagen uiterlijk. */
export type GEdge = { id: string; from: string; to: string; label?: string; dashed?: boolean;
  branch?: { decision: string; id: string }; dep?: { node: string; id: string }; owner?: string; look?: FlowLook };
export type Graph = { nodes: GNode[]; edges: GEdge[] };

export function buildGraph(items: FlowItem[]): Graph {
  const nodes: GNode[] = [{ id: "start", kind: "start", label: "Start" }];
  const edges: GEdge[] = [];
  const known = new Set(items.map((i) => i.id));
  const ends = new Map<string, string>();
  const end = (label = "Einde") => {
    if (!ends.has(label)) { const id = `end:${ends.size}`; ends.set(label, id); nodes.push({ id, kind: "end", label }); }
    return ends.get(label)!;
  };
  const edge = (from: string, to: string, label?: string, dashed?: boolean, meta: Pick<GEdge, "branch" | "dep" | "owner" | "look"> = {}) => {
    const had = edges.find((e) => e.from === from && e.to === to && e.label === label);
    if (had) Object.assign(had, meta); else edges.push({ id: `e${edges.length}`, from, to, label, dashed, ...meta });
  };

  // Hoofdlijn in eenheden: één taak, of een groep die tegelijk start.
  type Unit = { members: FlowItem[]; entry: string; exit: string };
  const units: Unit[] = [];
  const unitOf = new Map<string, Unit>();
  for (const it of items) {
    if (it.flow_lane === "side") continue;
    const last = units[units.length - 1];
    if (it.flow_parallel && last) last.members.push(it);
    else units.push({ members: [it], entry: it.id, exit: it.id });
  }
  units.forEach((u, i) => {
    if (u.members.length > 1) { u.entry = `fork:${i}`; u.exit = `join:${i}`; }
    u.members.forEach((m) => unitOf.set(m.id, u));
  });

  for (const it of items) {
    nodes.push({ id: it.id, kind: it.flow_kind, label: it.title, readiness: it.readiness, side: it.flow_lane === "side", ref: it.id, who: who(it) });
  }
  units.forEach((u) => {
    if (u.members.length < 2) return;
    nodes.push({ id: u.entry, kind: "fork", label: "" }, { id: u.exit, kind: "join", label: "" });
    u.members.forEach((m) => { edge(u.entry, m.id); if (m.flow_kind !== "decision") edge(m.id, u.exit); });
  });

  // Waar gaat "doorgaan" heen vanaf positie i in de lijst?
  const nextMain = (i: number) => {
    for (let j = i + 1; j < items.length; j++) {
      const u = unitOf.get(items[j].id);
      if (u && u !== unitOf.get(items[i].id)) return u.entry;
    }
    return end();
  };
  // Na een zijtak: door naar de volgende zijtak alleen als die bij dezelfde tak hoort (geen eigen tak ernaartoe);
  // een zijtak met een eigen tak is een alternatief en sluit dus weer aan op de hoofdlijn.
  const afterSide = (i: number) => items[i + 1]?.flow_lane === "side" && !targeted.has(items[i + 1].id) ? items[i + 1].id : nextMain(i);
  const proceed = (it: FlowItem, i: number) => {
    const u = unitOf.get(it.id);
    if (u && u.members.length > 1) return u.exit;          // binnen een groep: naar de samenvoegbalk
    return it.flow_lane === "side" ? afterSide(i) : nextMain(i);
  };

  edge("start", units[0]?.entry ?? items[0]?.id ?? end());
  const targeted = new Set(items.flatMap((i) => i.branches.filter((b) => b.kind === "node").map((b) => b.target_id)));
  items.forEach((it, i) => {
    if (it.flow_kind === "decision") {
      for (const b of it.branches) {
        const m = { branch: { decision: it.id, id: b.id }, look: b.look ?? null };
        if (b.kind === "next") edge(it.id, proceed(it, i), b.label, false, m);
        else if (b.kind === "end") edge(it.id, end(b.end_label || "Einde"), b.label, false, m);
        else if (b.target_id && known.has(b.target_id)) edge(it.id, b.target_id, b.label, false, m);
      }
      if (!it.branches.length) edge(it.id, proceed(it, i));
    } else {
      // In een groep bestaat de pijl naar de samenvoegbalk al; hier krijgt hij zijn eigenaar en uiterlijk.
      edge(it.id, proceed(it, i), undefined, false, { owner: it.id, look: it.look ?? null });
    }
    // Een zijtak zonder tak die ernaar wijst hangt aan het onderdeel ervoor, zodat hij niet los zweeft.
    if (it.flow_lane === "side" && !targeted.has(it.id)) {
      const prev = items[i - 1];
      edge(prev ? (prev.flow_lane === "side" ? prev.id : unitOf.get(prev.id)!.exit) : "start", it.id);
    }
  });
  // Samenvoegbalk gaat door naar de volgende eenheid.
  units.forEach((u, k) => {
    if (u.members.length < 2) return;
    const lastIdx = items.findIndex((x) => x.id === u.members[u.members.length - 1].id);
    edge(u.exit, units[k + 1] ? nextMain(lastIdx) : end());
  });

  // Pas na: binnen dit schema een stippelpijl, van elders een verwijzing die opent waar het staat.
  // Overbodig (en dus niet getekend): wachten op iets dat eerder in de volgorde staat en niet tegelijk loopt.
  const pos = new Map(items.map((x, i) => [x.id, i]));
  const implied = (from: string, to: string) => pos.get(from)! < pos.get(to)!
    && !(unitOf.get(from) && unitOf.get(from) === unitOf.get(to) && unitOf.get(to)!.members.length > 1);
  for (const it of items) {
    for (const d of it.depends_on) {
      const m = { dep: { node: it.id, id: d.id }, look: d.look ?? null };
      if (known.has(d.node_id)) { if (!implied(d.node_id, it.id)) edge(d.node_id, it.id, "pas na", true, m); }
      else {
        const id = `stub:${d.node_id}`;
        if (!nodes.some((n) => n.id === id)) nodes.push({ id, kind: "stub", label: d.title, ref: d.node_id });
        edge(id, it.id, "pas na", true, m);
      }
    }
  }
  return { nodes, edges };
}
