// Context voor een vraag: organisatiebrede guardrails eerst, daarna de meest relevante pagina's die de gebruiker
// mag lezen. Gedeeld door de MCP-tool get_context en de "test de context"-knop op de startpagina.
import type { Tx } from "./db.js";
import { governanceFor, referenceFor } from "./modules/registry.js";
import type { Page } from "./modules/types.js";

export const MAX_CONTEXT_PAGES = 5;
export const MAX_GUARDRAILS = 50;
const MAX_CONTEXT_CHARS = 40_000;   // totale tekst: guardrails eerst, dan relevante pagina's
const STOP = new Set(("de het een en van in op te dat die is voor met zijn er niet aan als bij ook om wat hoe wie waar " +
  "welke wanneer moet mag kan wij we ik je jij u onze ons mijn the a an and or of to in on for with is are be how what " +
  "who when where which do does can should our we").split(" "));

/** Zoektermen uit een vraag: woorden van 3+ tekens zonder stopwoorden, maximaal 12. */
export const termsOf = (q: string) =>
  [...new Set(q.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter((w) => !STOP.has(w)).slice(0, 12);

const textOf = (content: unknown) => {
  const t = (content as { text?: unknown } | null)?.text;
  return typeof t === "string" ? t : content == null ? "" : JSON.stringify(content);
};

export async function buildContext(tx: Tx, question: string, maxPages: number) {
  const gov = await governanceFor(tx);
  const ref = await referenceFor(tx);
  let budget = MAX_CONTEXT_CHARS;
  // Inhoud als tekst, binnen het budget; daarbuiten alleen id en titel (ophalen met get_page).
  const shape = (p: Page) => {
    const full = textOf(p.content);
    const body = full.slice(0, Math.max(0, budget));
    budget -= body.length;
    return { id: p.id, title: p.title, level: p.level ?? null, path: p.path,
      trail: p.trail?.map((c) => `${c.level}: ${c.title}`), owner: p.owner ?? null, version: p.version,
      sources: p.sources ?? [], ...(p.process ? { process: p.process } : {}), text: body, ...(body.length < full.length ? { truncated: true } : {}) };
  };
  // Guardrails uit referentiedata (los van de governance-module), daarna relevante bibliotheekpagina's.
  const guardrails = ((await ref?.guardrails(tx, MAX_GUARDRAILS)) ?? []).map(shape);
  const found = (await gov?.relevant(tx, termsOf(question), maxPages, [])) ?? [];
  // Taak/Stap: positie in het proces (volgorde, tegelijk, pas na, beslispunten) als tekst erbij.
  const flow = (await gov?.processText?.(tx, found.filter((p) => (p.position ?? 0) >= 4).map((p) => p.id))) ?? new Map<string, string>();
  const pages = found.map((p) => shape({ ...p, process: flow.get(p.id) }));
  return { question, guardrails, pages,
    note: pages.length ? "Organisatiebrede guardrails gaan vóór afdelingskennis. Bij 'truncated' de volledige tekst via get_page."
      : "Geen goedgekeurde pagina's gevonden die bij deze vraag passen (of je mag ze niet lezen). Zeg dat eerlijk; verzin niets." };
}
