// Rate limit per gebruiker en per tenant (per minuut) op alle /v1- en /mcp-verzoeken. Plafonds zet team NordStyr (platform).
// Faalt open bij een fout in de teller: dit beschermt tegen overbelasting, de toegang zelf blijft via auth en RLS geregeld.
import { withContext } from "./db.js";
import type { Identity } from "./auth.js";

export type RateBlock = { scope: "user" | "tenant"; limit: number; retryAfter: number };

export async function rateLimit(id: Identity): Promise<RateBlock | null> {
  try {
    const r = await withContext(id.tenantId, id.userId, async (tx) => (await tx`select app.rate_hit() as r`)[0].r) as
      { ok: boolean; scope?: "user" | "tenant"; limit?: number; retry_after?: number };
    return r.ok ? null : { scope: r.scope!, limit: r.limit!, retryAfter: Math.max(1, r.retry_after ?? 60) };
  } catch (e) {
    if ((e as { code?: string }).code === "42501") throw e;   // gebruiker niet (meer) actief: gewoon niet ingelogd
    console.error("rate_hit mislukt (open gelaten):", (e as Error).message);
    return null;
  }
}

export const rateBody = (b: RateBlock) => ({ error: "rate_limited", scope: b.scope, limit: b.limit, retry_after: b.retryAfter,
  message: `Te veel verzoeken (maximaal ${b.limit} per minuut${b.scope === "tenant" ? " voor de hele organisatie" : ""}). Probeer het over ${b.retryAfter} seconden opnieuw.` });
