// Schema-editor zonder tekenwerk: vertaalt wat iemand op het canvas doet (pijl trekken, knoop slepen, iets neerzetten)
// naar één aanroep van de bestaande flow-API. Puur, zodat het los te testen is; FlowCanvas.tsx voert het uit.
import type { FlowItem } from "../api";
import type { GNode } from "./flowGraph";

export type Call = { url: string; method: "POST" | "PATCH" | "DELETE"; body?: object; text: string };

/** Pijl van `from` naar `to`. Beslispunt: nieuwe tak (naar onderdeel of einde). Taak of verwijzing: "pas na". */
export function connect(from: GNode | undefined, to: GNode | undefined, items: FlowItem[]): Call | { error: string } {
  if (!from || !to || from.id === to.id) return { error: "Die pijl kan niet." };
  const lib = "/v1/library/nodes";
  if (from.kind === "decision") {
    const d = items.find((i) => i.id === from.id);
    const n = d?.branches.length ?? 0;
    const label = n === 0 ? "Ja" : n === 1 ? "Nee" : `Optie ${n + 1}`;
    if (to.kind === "end") return { url: `${lib}/${from.id}/branches`, method: "POST", body: { label, kind: "end", end_label: to.label }, text: `Tak "${label}" naar ${to.label}` };
    if (to.kind === "task" || to.kind === "decision") return { url: `${lib}/${from.id}/branches`, method: "POST", body: { label, kind: "node", target_id: to.id }, text: `Tak "${label}" naar ${to.label}` };
    return { error: "Een tak gaat naar een taak, beslispunt of einde." };
  }
  const src = from.kind === "stub" ? from.ref : from.kind === "task" ? from.id : undefined;
  if (!src) return { error: "Trek een pijl vanaf een taak of beslispunt." };
  if (to.kind !== "task" && to.kind !== "decision") return { error: "Een \"pas na\"-pijl gaat naar een taak of beslispunt." };
  if (items.find((i) => i.id === to.id)?.depends_on.some((d) => d.node_id === src)) return { error: "Die afhankelijkheid bestaat al." };
  return { url: `${lib}/${to.id}/dependencies`, method: "POST", body: { after_id: src }, text: `${to.label} pas na ${from.label}` };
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
