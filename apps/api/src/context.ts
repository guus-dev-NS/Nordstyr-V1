// Context voor een vraag: organisatiebrede guardrails eerst, daarna de meest relevante pagina's die de gebruiker
// mag lezen. Gedeeld door de MCP-tool get_context en de "test de context"-knop op de startpagina.
import type { Tx } from "./db.js";
import { governanceFor, referenceFor } from "./modules/registry.js";
import type { DocumentPage, Page } from "./modules/types.js";
import { filterExposed, OPEN, restrictive, type Exposure } from "./exposure.js";

export const MAX_CONTEXT_PAGES = 5;
export const MAX_GUARDRAILS = 50;
export const MAX_DOCUMENT_EXCERPTS = 4;   // passages uit geüploade documenten (richtlijnen & bronnen)
const PER_DOCUMENT = 2;                    // hoogstens zoveel passages uit hetzelfde document
const MAX_CONTEXT_CHARS = 40_000;
export const MAX_DOCUMENT_CHARS = 40_000;   // get_page op een document: zoveel tekst, daarna truncated   // totale tekst: guardrails eerst, dan relevante pagina's
const STOP = new Set(("de het een en van in op te dat die is voor met zijn er niet aan als bij ook om wat hoe wie waar " +
  "welke wanneer moet mag kan wij we ik je jij u onze ons mijn the a an and or of to in on for with is are be how what " +
  "who when where which do does can should our we " +
  "wil wilt willen krijg krijgt krijgen graag gaat gaan doe doet doen word wordt worden heb heeft hebben had " +
  "zou zouden moeten kunnen mogen iets alle elke deze dit dan nog naar uit over want maar door hun zij hij").split(" "));
const CANDIDATES = 20;   // ruime voorselectie uit de module; daarna herordenen we hier

/** Zoektermen uit een vraag: woorden van 3+ tekens zonder stopwoorden, maximaal 12. */
export const termsOf = (q: string) =>
  [...new Set(q.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter((w) => !STOP.has(w)).slice(0, 12);

const textOf = (content: unknown) => {
  const t = (content as { text?: unknown } | null)?.text;
  return typeof t === "string" ? t : content == null ? "" : JSON.stringify(content);
};

/** Lichte stam: lange woorden ingekort, zodat "terugbetaald" ook "terugbetaling" vindt en "klacht" ook "klachten". */
export const stemOf = (w: string) => (w.length <= 5 ? w : w.slice(0, Math.max(5, Math.ceil(w.length * 0.75))));

/**
 * Herordenen van kandidaten. Per zoekterm: titel telt 3, kruimelpad 1,5, inhoud 1, gewogen naar zeldzaamheid
 * (een term die in bijna elke kandidaat staat, zoals "klant", weegt weinig). Daarna vermenigvuldigd met het
 * aandeel gevonden termen, zodat een pagina die de hele vraag dekt boven een pagina met één veelvoorkomend woord komt.
 */
export function rankPages<P extends { title: string; path?: string[]; content: unknown }>(pages: P[], stems: string[], limit: number): P[] {
  if (!stems.length) return pages.slice(0, limit);
  const docs = pages.map((p) => ({ p, title: p.title.toLowerCase(),
    path: (p.path ?? []).slice(0, -1).join(" ").toLowerCase(), text: textOf(p.content).toLowerCase() }));
  const df = stems.map((s) => docs.filter((d) => d.title.includes(s) || d.path.includes(s) || d.text.includes(s)).length);
  const scored = docs.map((d, i) => {
    let score = 0, hit = 0;
    stems.forEach((s, k) => {
      const w = d.title.includes(s) ? 3 : d.path.includes(s) ? 1.5 : d.text.includes(s) ? 1 : 0;
      if (!w) return;
      hit++;
      score += w * Math.log(1 + docs.length / df[k]);
    });
    return { p: d.p, i, score: score * (hit / stems.length) };
  });
  return scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, limit).map((x) => x.p);
}


/** `exposure`: regels voor wat AI krijgt (exposure.ts); `withheld` = aantal items dat daardoor is achtergehouden. */
export async function buildContext(tx: Tx, question: string, maxPages: number, exposure: Exposure = OPEN) {
  let withheld = 0;
  const keep = <P extends Page>(items: P[]) => { const r = filterExposed(exposure, items); withheld += r.withheld; return r.items; };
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
  // Guardrails uit richtlijnen & bronnen (los van de governance-module), daarna relevante bibliotheekpagina's.
  const guardrails = keep((await ref?.guardrails(tx, MAX_GUARDRAILS)) ?? []).map(shape);
  const stems = [...new Set(termsOf(question).map(stemOf))];
  // Passages uit geüploade documenten bij richtlijnen & bronnen, ook guardrails: direct na de onderwerpen.
  const perDoc = new Map<string, number>();
  const excerpts = rankPages(keep((await ref?.documentExcerpts?.(tx, stems, MAX_DOCUMENT_EXCERPTS)) ?? []), stems, 50)
    .filter((p) => { const n = perDoc.get(p.id) ?? 0; perDoc.set(p.id, n + 1); return n < PER_DOCUMENT; })
    .slice(0, MAX_DOCUMENT_EXCERPTS);
  const documents = excerpts.map((p: DocumentPage) => ({ ...shape(p), item_id: p.item_id, file_name: p.file_name }));
  // Met regels ruimer voorselecteren, zodat er na het filteren genoeg overblijft.
  const candidates = keep((await gov?.relevant(tx, stems, Math.max(CANDIDATES * (restrictive(exposure) ? 3 : 1), maxPages), [])) ?? []);
  const found = rankPages(candidates, stems, maxPages);
  // Taak/Stap: positie in het proces (volgorde, tegelijk, pas na, beslispunten) als tekst erbij.
  const flowPositions = new Set((await gov?.describe(tx))?.levels.filter((l) => l.has_flow).map((l) => l.position));
  const flow = (await gov?.processText?.(tx, found.filter((p) => flowPositions.has(p.position ?? 0)).map((p) => p.id))) ?? new Map<string, string>();
  const pages = found.map((p) => shape({ ...p, process: flow.get(p.id) }));
  return { question, guardrails, documents, pages, withheld,
    note: pages.length || documents.length ? "Organisatiebrede guardrails (onderwerpen en passages uit hun documenten) gaan vóór afdelingskennis. " +
      "Bij 'truncated' of voor een heel document de volledige tekst via get_page met het id."
      : "Geen goedgekeurde pagina's gevonden die bij deze vraag passen (of je mag ze niet lezen). Zeg dat eerlijk; verzin niets." };
}
