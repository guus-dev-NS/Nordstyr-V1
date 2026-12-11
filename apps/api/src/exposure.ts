// Wat AI krijgt (besluit Guus 11 dec 2026: standaard open, per koppeling dicht te zetten). Regels in de kern
// (app.ai_exposure_rules), op item-id, los van het kennismodel: een regel op een item geldt ook voor alles eronder,
// want we toetsen het item én zijn kruimelpad (trail). Blokkeren wint van toestaan. Bij een koppeling op
// 'allowlist' moet het item of een voorouder toegestaan zijn.
import type { Tx } from "./db.js";

export type Exposure = { mode: "open" | "allowlist"; blocked: Set<string>; allowed: Set<string> };
/** Alles wat een item kan vastpinnen: zijn id, zijn kruimelpad en (bij een document) zijn onderwerp. */
type Scoped = { id: string; trail?: { id: string }[]; item_id?: string };

export const OPEN: Exposure = { mode: "open", blocked: new Set(), allowed: new Set() };

export async function loadExposure(tx: Tx, clientId: string | null | undefined): Promise<Exposure> {
  const [r] = await tx`select mode, blocked, allowed from app.ai_exposure(${clientId ?? null}::uuid)`;
  if (!r) return OPEN;
  return { mode: r.mode === "allowlist" ? "allowlist" : "open", blocked: new Set(r.blocked as string[]), allowed: new Set(r.allowed as string[]) };
}

export const scopeOf = (p: Scoped) => [p.id, ...(p.trail?.map((c) => c.id) ?? []), ...(p.item_id ? [p.item_id] : [])];

export function exposed(e: Exposure, p: Scoped): boolean {
  if (e.mode === "open" && !e.blocked.size) return true;
  const ids = scopeOf(p);
  if (ids.some((id) => e.blocked.has(id))) return false;
  return e.mode === "open" || ids.some((id) => e.allowed.has(id));
}

/** Splitst in wat AI mag krijgen en hoeveel er is achtergehouden (alleen het aantal gaat naar het leveringslog). */
export function filterExposed<P extends Scoped>(e: Exposure, items: P[]): { items: P[]; withheld: number } {
  const ok = items.filter((p) => exposed(e, p));
  return { items: ok, withheld: items.length - ok.length };
}

export const restrictive = (e: Exposure) => e.mode === "allowlist" || e.blocked.size > 0;
