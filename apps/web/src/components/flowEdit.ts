// Schema-editor zonder tekenwerk: vertaalt wat iemand op het canvas doet (pijl trekken, knoop slepen, iets neerzetten)
// naar een concept: een lijst Op's die lokaal op de volgorde wordt toegepast (applyOp) en pas bij "Opslaan" als bestaande
// flow-API-aanroepen in volgorde wordt uitgevoerd (execOp). impact() vat samen wat opslaan verandert. Puur en los te testen.
import { api, type FlowItem, type FlowLook } from "../api";
import type { GNode } from "./flowGraph";
import { tr } from "../i18n";

export type Op =
  | { t: "move"; id: string; after: string | null; parallel?: boolean }
  | { t: "add"; id: string; kind: "task" | "decision"; title: string; after: string | null }
  | { t: "remove"; id: string }
  | { t: "rename"; id: string; title: string }
  | { t: "pos"; id: string; x: number | null; y: number | null }
  | { t: "branch"; decision: string; bid: string; label: string; kind: "node" | "end"; target_id?: string; end_label?: string }
  | { t: "unbranch"; decision: string; bid: string }
  | { t: "rebranch"; decision: string; bid: string; label?: string; kind?: "node" | "end"; target_id?: string | null; end_label?: string | null }
  | { t: "dep"; node: string; did: string; after_id: string; title: string }
  | { t: "undep"; node: string; did: string }
  // Uiterlijk van een pijl: volgordepijl uit een onderdeel, een tak of een "pas na".
  | { t: "look"; id: string; look: FlowLook }
  | { t: "branchlook"; decision: string; bid: string; look: FlowLook }
  | { t: "deplook"; node: string; did: string; look: FlowLook };

let seq = 0;
export const tmpId = () => `new:${++seq}`;
const isTmp = (id: string) => id.startsWith("new:");
const lib = "/v1/library/nodes";

/** Uitvoerder van een onderdeel instellen (null = wissen). */
export const setPerformer = (id: string, performer: { kind: string; id: string } | null) =>
  api(`${lib}/${id}`, { method: "PATCH", body: { performer } });

/** Het concept op de volgorde toegepast (lokaal, niets naar de server). */
export function applyOp(items: FlowItem[], o: Op): FlowItem[] {
  const place = (list: FlowItem[], it: FlowItem, after: string | null) => {
    const at = after ? list.findIndex((i) => i.id === after) + 1 : 0;
    return [...list.slice(0, at), it, ...list.slice(at)];
  };
  switch (o.t) {
    case "move": { const it = items.find((i) => i.id === o.id);
      return it ? place(items.filter((i) => i.id !== o.id), o.parallel === undefined ? it : { ...it, flow_parallel: o.parallel }, o.after) : items; }
    case "add": return place(items, { id: o.id, title: o.title, flow_kind: o.kind, flow_lane: "main", flow_parallel: false, readiness: "gap", depends_on: [],
      branches: o.kind === "decision" ? [{ id: `${o.id}:ja`, label: "Ja", kind: "next", target_id: null, end_label: null },
        { id: `${o.id}:nee`, label: "Nee", kind: "end", target_id: null, end_label: "Einde" }] : [] }, o.after);
    case "pos": return items.map((i) => i.id === o.id ? { ...i, x: o.x, y: o.y } : i);
    case "rename": return items.map((i) => i.id === o.id ? { ...i, title: o.title } : i);
    case "remove": return items.filter((i) => i.id !== o.id).map((i) => ({ ...i, branches: i.branches.filter((b) => b.target_id !== o.id), depends_on: i.depends_on.filter((d) => d.node_id !== o.id) }));
    case "branch": return items.map((i) => i.id !== o.decision ? i : { ...i, branches: [...i.branches, { id: o.bid, label: o.label, kind: o.kind, target_id: o.target_id ?? null, end_label: o.end_label ?? null }] });
    case "rebranch": { const { t: _t, decision, bid, ...ch } = o;
      return items.map((i) => i.id !== decision ? i : { ...i, branches: i.branches.map((b) => b.id === bid ? { ...b, ...ch } : b) }); }
    case "unbranch": return items.map((i) => i.id !== o.decision ? i : { ...i, branches: i.branches.filter((b) => b.id !== o.bid) });
    case "dep": return items.map((i) => i.id !== o.node ? i : { ...i, depends_on: [...i.depends_on, { id: o.did, node_id: o.after_id, title: o.title }] });
    case "undep": return items.map((i) => i.id !== o.node ? i : { ...i, depends_on: i.depends_on.filter((d) => d.id !== o.did) });
    case "look": return items.map((i) => i.id === o.id ? { ...i, look: o.look } : i);
    case "branchlook": return items.map((i) => i.id !== o.decision ? i : { ...i, branches: i.branches.map((b) => b.id === o.bid ? { ...b, look: o.look } : b) });
    case "deplook": return items.map((i) => i.id !== o.node ? i : { ...i, depends_on: i.depends_on.map((d) => d.id === o.did ? { ...d, look: o.look } : d) });
  }
}
export const draftItems = (base: FlowItem[], ops: Op[]) => ops.reduce(applyOp, base);

/** Voegt een handeling toe aan het concept. Wat een nieuw (nog niet opgeslagen) ding ongedaan maakt, haalt het gewoon weg. */
export function addOp(base: FlowItem[], ops: Op[], o: Op): Op[] {
  const cur = draftItems(base, ops);
  const drop = (id: string, ownAfter?: string | null): Op[] =>
    ops.filter((x) => !Object.entries(x).some(([k, v]) => k !== "after" && v === id)).map((x) =>
      (x.t === "move" || x.t === "add") && x.after === id ? { ...x, after: ownAfter ?? null } : x);
  if (o.t === "remove") {
    const prev = cur[cur.findIndex((i) => i.id === o.id) - 1]?.id ?? null;
    const rest = drop(o.id, prev);
    return isTmp(o.id) ? rest : [...rest, o];
  }
  if (o.t === "rebranch") {   // nieuwe tak: in de toevoeging zelf; anders één wijziging per tak, samengevoegd
    const { t: _t, decision: _d, bid, ...ch } = o;
    if (isTmp(bid)) return ops.map((x) => (x.t === "branch" && x.bid === bid ? { ...x, ...ch, target_id: ch.target_id === null ? undefined : ch.target_id ?? x.target_id, end_label: ch.end_label === null ? undefined : ch.end_label ?? x.end_label } as Op : x));
    const prev = ops.find((x): x is typeof o => x.t === "rebranch" && x.bid === bid);
    return [...ops.filter((x) => x !== prev), prev ? { ...prev, ...o } : o];
  }
  if (o.t === "unbranch" && isTmp(o.bid)) return ops.filter((x) => !(x.t === "branch" && x.bid === o.bid));
  if (o.t === "undep" && isTmp(o.did)) return ops.filter((x) => !(x.t === "dep" && x.did === o.did));
  if (o.t === "rename") {   // nieuw onderdeel: naam in de toevoeging zelf; anders één rename per onderdeel
    if (isTmp(o.id)) return ops.map((x) => (x.t === "add" && x.id === o.id ? { ...x, title: o.title } : x));
    const rest = ops.filter((x) => !(x.t === "rename" && x.id === o.id));
    return base.find((i) => i.id === o.id)?.title === o.title ? rest : [...rest, o];
  }
  if (o.t === "pos") {
    const rest = ops.filter((x) => !(x.t === "pos" && x.id === o.id));
    const was = base.find((i) => i.id === o.id);
    return was && (was.x ?? null) === o.x && (was.y ?? null) === o.y ? rest : [...rest, o];
  }
  if (o.t === "look" || o.t === "branchlook" || o.t === "deplook") {   // één uiterlijk per pijl; terug naar het origineel = weg
    const key = (x: Op) => x.t === "look" ? `n:${x.id}` : x.t === "branchlook" ? `b:${x.bid}` : x.t === "deplook" ? `d:${x.did}` : null;
    const rest = ops.filter((x) => key(x) !== key(o));
    const was = o.t === "look" ? base.find((i) => i.id === o.id)?.look
      : o.t === "branchlook" ? base.find((i) => i.id === o.decision)?.branches.find((b) => b.id === o.bid)?.look
      : base.find((i) => i.id === o.node)?.depends_on.find((d) => d.id === o.did)?.look;
    return JSON.stringify(was ?? null) === JSON.stringify(o.look ?? null) ? rest : [...rest, o];
  }
  if (o.t === "move") return [...ops.filter((x) => !(x.t === "move" && x.id === o.id)), o];
  return [...ops, o];
}

/** Voert één handeling uit op de flow-API; `ids` vertaalt nieuwe tijdelijke ids naar echte. */
export async function execOp(o: Op, parent: string, ids: Map<string, string>) {
  const r = (x: string | null | undefined) => (x ? ids.get(x) ?? x : x ?? null);
  const call = (url: string, method: "POST" | "PATCH" | "DELETE", body?: object) => api<{ id: string }>(url, { method, body });
  switch (o.t) {
    case "move": await call(`${lib}/${o.id}/flow`, "PATCH", { after: r(o.after), ...(o.parallel === undefined ? {} : { flow_parallel: o.parallel }) }); break;
    case "add": {
      const n = await call(lib, "POST", { parent_id: parent, title: o.title });
      ids.set(o.id, n.id);
      await call(`${lib}/${n.id}/flow`, "PATCH", { after: r(o.after), ...(o.kind === "decision" ? { flow_kind: "decision" } : {}) });
      if (o.kind === "decision") {
        await call(`${lib}/${n.id}/branches`, "POST", { label: "Ja", kind: "next" });
        await call(`${lib}/${n.id}/branches`, "POST", { label: "Nee", kind: "end", end_label: "Einde" });
      }
      break;
    }
    case "rename": await call(`${lib}/${r(o.id)}`, "PATCH", { title: o.title }); break;
    case "pos": await call(`${lib}/${r(o.id)}/flow`, "PATCH", { x: o.x, y: o.y }); break;
    case "remove": await call(`${lib}/${o.id}`, "DELETE"); break;
    case "branch": await call(`${lib}/${r(o.decision)}/branches`, "POST", { label: o.label, kind: o.kind, ...(o.target_id ? { target_id: r(o.target_id) } : {}), ...(o.end_label ? { end_label: o.end_label } : {}) }); break;
    case "rebranch": { const { t: _t, decision, bid, ...ch } = o; await call(`${lib}/${decision}/branches/${bid}`, "PATCH", { ...ch, ...(ch.target_id ? { target_id: r(ch.target_id) } : {}) }); break; }
    case "unbranch": await call(`${lib}/${o.decision}/branches/${o.bid}`, "DELETE"); break;
    case "dep": await call(`${lib}/${r(o.node)}/dependencies`, "POST", { after_id: r(o.after_id) }); break;
    case "undep": await call(`${lib}/${o.node}/dependencies/${o.did}`, "DELETE"); break;
    case "look": await call(`${lib}/${r(o.id)}/flow`, "PATCH", { look: o.look }); break;
    case "branchlook": await call(`${lib}/${o.decision}/branches/${o.bid}`, "PATCH", { look: o.look }); break;
    case "deplook": await call(`${lib}/${o.node}/dependencies/${o.did}`, "PATCH", { look: o.look }); break;
  }
}

/** Wat opslaan verandert, voor de impactmelding. `severe` = iets met inhoud of een verwijzing buiten dit proces. */
export function impact(base: FlowItem[], ops: Op[]): { lines: string[]; severe: boolean } {
  const title = (id: string) => base.find((i) => i.id === id)?.title ?? ops.flatMap((o) => (o.t === "add" && o.id === id ? [o.title] : []))[0] ?? tr("onderdeel");
  const inProc = (id: string) => base.some((i) => i.id === id) || ops.some((o) => o.t === "add" && o.id === id);
  const lines: string[] = []; let severe = false;
  const adds = ops.filter((o) => o.t === "add") as Extract<Op, { t: "add" }>[];
  if (adds.length) lines.push(tr("Nieuw: {items}", { items: adds.map((a) => `${a.kind === "decision" ? tr("beslispunt") : tr("onderdeel")} "${a.title}"`).join(", ") }));
  for (const o of ops) if (o.t === "remove") {
    const it = base.find((i) => i.id === o.id);
    const note = it?.readiness === "ready" ? ` ${tr("(heeft gepubliceerde inhoud)")}` : it?.readiness === "waiting" ? ` ${tr("(heeft een voorstel in behandeling)")}` : "";
    if (note) severe = true;
    lines.push(`${tr("Verwijderd, met alles wat eronder staat:")} "${it?.title ?? tr("onderdeel")}"${note}`);
    for (const i of base) for (const d of i.depends_on) if (d.node_id === o.id && !ops.some((x) => x.t === "remove" && x.id === i.id))
      lines.push(tr("\"{a}\" gaat niet meer \"pas na\" \"{b}\"", { a: i.title, b: it?.title ?? "" }));
  }
  for (const o of ops) if (o.t === "rename") lines.push(tr("Hernoemd: \"{a}\" wordt \"{b}\"", { a: title(o.id), b: o.title }));
  const placed = ops.filter((o) => o.t === "pos" && !ops.some((x) => x.t === "remove" && x.id === o.id)).length;
  if (placed) lines.push(tr(placed === 1 ? "Plek in het schema gewijzigd: {n} onderdeel (de volgorde blijft bepalend voor AI)" : "Plek in het schema gewijzigd: {n} onderdelen (de volgorde blijft bepalend voor AI)", { n: placed }));
  const looks = ops.filter((o) => o.t === "look" || o.t === "branchlook" || o.t === "deplook").length;
  if (looks) lines.push(tr(looks === 1 ? "Uiterlijk van {n} pijl gewijzigd (label of knik; alleen weergave)" : "Uiterlijk van {n} pijlen gewijzigd (label of knik; alleen weergave)", { n: looks }));
  const moves = ops.filter((o) => o.t === "move");
  if (moves.length) lines.push(`${tr("Volgorde gewijzigd:")} ${moves.map((m) => `"${title(m.id)}"`).join(", ")}`);
  for (const o of ops) {
    if (o.t === "branch") lines.push(tr("Tak \"{a}\" toegevoegd aan \"{b}\"", { a: o.label, b: title(o.decision) }));
    if (o.t === "rebranch") lines.push(`${tr("Tak van \"{a}\" gewijzigd", { a: title(o.decision) })}${o.label ? `: "${o.label}"` : ""}${o.kind ? ` ${tr("(ander doel)")}` : ""}`);
    if (o.t === "unbranch") lines.push(tr("Tak \"{a}\" verwijderd van \"{b}\"", { a: base.find((i) => i.id === o.decision)?.branches.find((b) => b.id === o.bid)?.label ?? "", b: title(o.decision) }));
    if (o.t === "dep") { const out = !inProc(o.after_id); if (out) severe = true;
      lines.push(`${tr("\"{a}\" pas na \"{b}\"", { a: title(o.node), b: o.title })}${out ? ` ${tr("(ander proces: raakt dat proces)")}` : ""}`); }
    if (o.t === "undep") { const d = base.find((i) => i.id === o.node)?.depends_on.find((x) => x.id === o.did); const out = !!d && !inProc(d.node_id); if (out) severe = true;
      lines.push(`${tr("\"{a}\" niet meer pas na \"{b}\"", { a: title(o.node), b: d?.title ?? "" })}${out ? ` ${tr("(ander proces)")}` : ""}`); }
  }
  return { lines, severe };
}

export type ArrowMode = "seq" | "dep";
type Conn = (Op & { text: string }) | { error: string };

/**
 * Pijl van `from` naar `to`, zoals in een gewone flowchart-maker. Beslispunt: nieuwe tak (naar onderdeel of einde).
 * Volgorde (mode "seq", standaard): `to` komt direct na `from`; heeft `from` al een volgende, dan start `to` tegelijk met
 * die volgende (tweede pijl = parallel). `insert` (pijlpunt omhangen) voegt altijd tussen. Start = vooraan, naar Einde = achteraan.
 * mode "dep" of vanaf een verwijzing: "pas na".
 */
export function connect(from: GNode | undefined, to: GNode | undefined, items: FlowItem[], mode: ArrowMode = "seq", insert = false): Conn {
  if (!from || !to || from.id === to.id) return { error: tr("Die pijl kan niet.") };
  if (to.kind === "start") return { error: tr("Er gaat geen pijl naar Start.") };
  if (from.kind === "decision") {
    const d = items.find((i) => i.id === from.id);
    const n = d?.branches.length ?? 0;
    const label = n === 0 ? tr("Ja") : n === 1 ? tr("Nee") : tr("Optie {n}", { n: n + 1 });
    const bid = tmpId();
    if (to.kind === "end") return { t: "branch", decision: from.id, bid, label, kind: "end", end_label: to.label, text: tr("Tak \"{a}\" naar {b}", { a: label, b: to.label }) };
    if (to.kind === "task" || to.kind === "decision") return { t: "branch", decision: from.id, bid, label, kind: "node", target_id: to.id, text: tr("Tak \"{a}\" naar {b}", { a: label, b: to.label }) };
    return { error: tr("Een tak gaat naar een taak, beslispunt of einde.") };
  }
  if (mode === "dep" || from.kind === "stub") {
    const src = from.kind === "stub" ? from.ref : from.kind === "task" ? from.id : undefined;
    if (!src) return { error: tr("Trek een \"pas na\"-pijl vanaf een taak.") };
    if (to.kind !== "task" && to.kind !== "decision") return { error: tr("Een \"pas na\"-pijl gaat naar een taak of beslispunt.") };
    if (items.find((i) => i.id === to.id)?.depends_on.some((d) => d.node_id === src)) return { error: tr("Die afhankelijkheid bestaat al.") };
    return { t: "dep", node: to.id, did: tmpId(), after_id: src, title: from.label, text: tr("{a} pas na {b}", { a: to.label, b: from.label }) };
  }
  if (from.kind !== "start" && from.kind !== "task") return { error: tr("Trek een pijl vanaf een onderdeel of Start.") };
  const last = items[items.length - 1]?.id ?? null;
  if (to.kind === "end") {
    if (from.kind === "start") return { error: tr("Van Start direct naar Einde kan niet.") };
    if (from.id === last) return { error: tr("Dit onderdeel is al het laatste.") };
    return { t: "move", id: from.id, after: last, parallel: false, text: tr("{a} is nu het laatste onderdeel", { a: from.label }) };
  }
  if (to.kind !== "task" && to.kind !== "decision") return { error: tr("Een pijl gaat naar een onderdeel of Einde.") };
  const after = from.kind === "start" ? null : from.id;
  const at = after ? items.findIndex((i) => i.id === after) : -1;
  // De volgende op de hoofdlijn na `from` (met de rest van zijn groep): daar komt een tweede pijl naast.
  let k = at + 1;
  while (items[k] && items[k].flow_lane === "side") k++;
  const next = items[k];
  if (next?.id === to.id && !next.flow_parallel) return { error: tr("Die pijl bestaat al.") };
  if (!insert && next && next.id !== to.id) {
    let g = k; while (items[g + 1]?.flow_parallel) g++;
    if (items.slice(k, g + 1).some((i) => i.id === to.id)) return { error: tr("Die pijl bestaat al.") };
    return { t: "move", id: to.id, after: items[g].id, parallel: true, text: tr("{a} start nu tegelijk met {b}", { a: to.label, b: next.title }) };
  }
  return { t: "move", id: to.id, after, parallel: false, text: from.kind === "start" ? tr("{a} is nu het eerste onderdeel", { a: to.label }) : tr("{a} komt nu direct na {b}", { a: to.label, b: from.label }) };
}

/**
 * Plek in de volgorde voor iets op hoogte `y`: het onderdeel waar het na komt (null = vooraan).
 * `ys` = middenhoogte per onderdeel op het canvas; `skip` = het onderdeel dat zelf versleept wordt.
 */
export function afterAt(items: FlowItem[], ys: Map<string, number>, y: number, skip?: string): string | null {
  let after: string | null = null;
  for (const it of items) {
    if (it.id === skip) continue;
    const iy = ys.get(it.id);
    if (iy === undefined) continue;
    if (iy < y) after = it.id; else break;
  }
  return after;
}

/** Het onderdeel dat nu direct vóór `id` staat (null = vooraan). */
export const prevOf = (items: FlowItem[], id: string) => items[items.findIndex((i) => i.id === id) - 1]?.id ?? null;
