// Govern-AI: analyse van de kennisbank door een taalmodel, met uitvoer als voorstel (nooit publiceren).
// Module-agnostisch: leest en schrijft alleen via GovernanceModule/ReferenceModule; zonder governance-module geen analyse.
// Rechten: alles loopt met de RLS-context van de gebruiker. Wat hij niet mag zien, ziet het model niet; een voorstel
// komt er alleen op pagina's waar hij mag bijdragen. Het model draait buiten de transactie en altijd via guardModel.
import { Hono } from "hono";
import type { Identity } from "./auth.js";
import { withContext, type Tx } from "./db.js";
import { guardModel, QuotaError, quotaResponse } from "./capture/guard.js";
import { resolveModel, type ModelConfig } from "./capture/model.js";
import { validateAnalysis, type Analysis, type Finding } from "./capture/analyze.js";
import { governanceFor, referenceFor } from "./modules/registry.js";
import type { GovernanceModule } from "./modules/types.js";

type Env = { Variables: { identity: Identity } };
export const MAX_PAGES = 60, MAX_PAGE_CHARS = 2500, MAX_GUARDRAILS = 15;

const textOf = (content: unknown): string => {
  const c = content as { text?: unknown } | null;
  return (typeof c?.text === "string" ? c.text : JSON.stringify(content ?? "")).slice(0, MAX_PAGE_CHARS);
};
const esc = (s: string) => s.replace(/<\/?(page|richtlijn|review_verlopen)[^>]*>|<\/document>/gi, "");

/** Gepubliceerde pagina's onder `parent` (of de hele kennisbank), breedte eerst, hoogstens MAX_PAGES. */
export async function collectInput(tx: Tx, gov: GovernanceModule, parent?: string) {
  const pages = new Map<string, { title: string; path: string; text: string }>();
  let queue = (await gov.list(tx, parent)).map((i) => i.id);
  if (parent) { const p = await gov.get(tx, parent); if (p?.version != null) pages.set(parent, { title: p.title, path: (p.path ?? []).join(" > "), text: textOf(p.content) }); }
  const seen = new Set<string>(queue);
  while (queue.length && pages.size < MAX_PAGES) {
    const id = queue.shift()!;
    const p = await gov.get(tx, id);
    if (!p) continue;
    if (p.version != null) pages.set(id, { title: p.title, path: [...(p.path ?? []), p.title].join(" > "), text: textOf(p.content) });
    for (const k of await gov.list(tx, id)) if (!seen.has(k.id)) { seen.add(k.id); queue.push(k.id); }
  }
  const guardrails = (await (await referenceFor(tx))?.guardrails(tx, MAX_GUARDRAILS)) ?? [];
  const due = new Set((await gov.reviewDue?.(tx) ?? []).map((r) => r.id));
  const input = [
    ...guardrails.map((g) => `<richtlijn pad="${esc((g.path ?? []).join(" > "))}" titel="${esc(g.title)}">${esc(textOf(g.content))}</richtlijn>`),
    ...[...pages].map(([id, p]) => `<page id="${id}" pad="${esc(p.path)}">${esc(p.text)}</page>`),
    ...(due.size ? [`<review_verlopen>${[...due].filter((i) => pages.has(i)).join(", ")}</review_verlopen>`] : []),
  ].join("\n");
  return { input, ids: new Set(pages.keys()), pages: pages.size, guardrails: guardrails.length };
}

export type FindingResult = Finding & { node_title: string | null; proposal: { version: number } | null };

/** Bevindingen opslaan als voorstel (alleen met herziene tekst, alleen waar de gebruiker mag bijdragen, niet bovenop een open voorstel). */
export async function storeProposals(tx: Tx, gov: GovernanceModule, a: Analysis, modelName: string): Promise<FindingResult[]> {
  const nodeIds = [...new Set(a.findings.flatMap((f) => [f.node_id, ...f.related_ids]).filter(Boolean))];
  const titles = await gov.titles(tx, nodeIds);
  const open = (await gov.openProposals?.(tx, nodeIds)) ?? new Map();
  const out: FindingResult[] = [];
  for (const f of a.findings) {
    let proposal: { version: number } | null = null;
    if (f.node_id && f.proposed_text && !open.has(f.node_id)) {
      const note = `Govern-AI (${f.kind}, ${modelName}): ${f.title}. ${f.rationale}`.slice(0, 1000);
      const v = await gov.addVersion(tx, f.node_id, { format: "markdown", text: f.proposed_text }, "proposed", note);
      if (v) { proposal = { version: v.version }; open.set(f.node_id, { title: f.title, version: v.version }); }
    }
    out.push({ ...f, node_title: titles.get(f.node_id) ?? null, proposal });
  }
  return out;
}

export const governAi = new Hono<Env>();
const run = <T>(id: Identity, fn: Parameters<typeof withContext<T>>[2]) => withContext(id.tenantId, id.userId, fn);

// POST /v1/govern/analyze { parent?: uuid }: analyseer de kennisbank (of een deel) met het Govern-model.
governAi.post("/analyze", async (c) => {
  const id = c.get("identity");
  const b = await c.req.json().catch(() => ({})) as { parent?: unknown };
  const parent = typeof b.parent === "string" && /^[0-9a-f-]{36}$/i.test(b.parent) ? b.parent : undefined;
  const ctx = await run(id, async (tx) => {
    const gov = await governanceFor(tx);
    if (!gov) return null;
    const cfg = (await tx`select settings#>'{ai_models,govern}' as cfg from app.tenants where id = app.current_tenant()`)[0]?.cfg as ModelConfig;
    return { cfg, ...(await collectInput(tx, gov, parent)) };
  });
  if (!ctx) return c.json({ error: "not_found" }, 404);
  if (!ctx.pages) return c.json({ summary: "Er is nog geen goedgekeurde kennis om te analyseren.", findings: [], pages: 0, model: null });
  const raw = resolveModel(ctx.cfg);
  if (!raw) return c.json({ error: "no_model" }, 503);
  const model = guardModel(raw, id);
  let analysis: Analysis;
  try {
    analysis = validateAnalysis(await model.analyze(ctx.input), ctx.ids);
  } catch (e) {
    if (e instanceof QuotaError) return c.json(quotaResponse(e), 429);
    console.error("govern-analyse mislukt:", (e as Error).message);
    return c.json({ error: "model_failed" }, 502);
  }
  const findings = await run(id, async (tx) => { const gov = await governanceFor(tx); return gov ? storeProposals(tx, gov, analysis, model.name) : []; });
  return c.json({ summary: analysis.summary, findings, pages: ctx.pages, guardrails: ctx.guardrails, model: model.name });
});
