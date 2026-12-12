import { FORMAT, FREQUENCIES, KIND_EXCHANGE, KIND_MAINTAINS, KIND_USES, LAYERS, LEVEL_CHILD, SYSTEM_STATUSES, TECHNIQUES, type Pack } from "./types.ts";
import { relDays } from "./util.ts";

export type CatalogEntry = { name: string; dir: "capture" | "deliver" };
export type Result = { errors: string[]; warnings: string[]; stats: Record<string, number> };

/** Echte merk- en bedrijfsnamen die nooit in een demo horen. Uitbreidbaar via opties. */
export const FORBIDDEN = ["bosch", "siemens", "vaillant", "daikin", "eneco", "essent", "unica", "croon", "kuijpers", "engie", "priva", "gmail", "hotmail", "outlook.com"];

/** Leest de catalogus uit apps/web/src/connections/catalog.ts (rijen ["Naam", "capture"|"deliver", ...]); de validator hangt zo niet van de webcode af. */
export function parseCatalog(src: string): CatalogEntry[] {
  return [...src.matchAll(/^\s*\["([^"]+)",\s*"(capture|deliver)"/gm)].map((m) => ({ name: m[1], dir: m[2] as "capture" | "deliver" }));
}

export function validate(pack: Pack, opts: { catalog?: CatalogEntry[]; forbidden?: string[] } = {}): Result {
  const errors: string[] = [], warnings: string[] = [];
  const err = (m: string) => errors.push(m);
  if (pack.format !== FORMAT) err(`onbekend formaat ${pack.format}`);

  // 1. Sleutels uniek per ruimte
  const dup = (what: string, keys: string[]) => { const s = new Set<string>(); for (const k of keys) { if (s.has(k)) err(`dubbele ${what}-sleutel: ${k}`); s.add(k); } return s; };
  const depts = dup("afdeling", pack.org.departments.map((d) => d.key));
  const users = new Map(pack.org.users.map((u) => [u.key, u]));
  dup("gebruiker", pack.org.users.map((u) => u.key));
  const agents = dup("agent", pack.org.agents.map((a) => a.key));
  const nodes = new Map(pack.library.nodes.map((n) => [n.key, n]));
  dup("knoop", pack.library.nodes.map((n) => n.key));
  const cabinets = dup("kast", pack.reference.cabinets.map((c) => c.key));
  const refItems = dup("richtlijn", pack.reference.items.map((i) => i.key));
  const all = [...depts, ...users.keys(), ...agents, ...nodes.keys(), ...cabinets, ...refItems];
  if (new Set(all).size !== all.length) err("sleutels overlappen tussen ruimtes (afdeling/gebruiker/agent/knoop/richtlijn)");

  // 2. Organisatie
  for (const u of pack.org.users) {
    if (!depts.has(u.department)) err(`gebruiker ${u.key}: onbekende afdeling ${u.department}`);
    if (!u.email.endsWith("@demo.invalid")) err(`gebruiker ${u.key}: e-mail moet op @demo.invalid eindigen`);
  }
  const emails = pack.org.users.map((u) => u.email); if (new Set(emails).size !== emails.length) err("dubbele e-mailadressen");

  // 3. Ladder, eigenaars, uitvoerders
  const children = new Map<string, string[]>();
  for (const n of pack.library.nodes) {
    if (n.parent === null) { if (n.level !== "afdeling") err(`${n.key}: root moet afdeling zijn`); }
    else {
      const p = nodes.get(n.parent);
      if (!p) { err(`${n.key}: ouder ${n.parent} bestaat niet`); continue; }
      if (LEVEL_CHILD[p.level] !== n.level) err(`${n.key}: ${n.level} onder ${p.level} breekt de ladder`);
      (children.get(n.parent) ?? children.set(n.parent, []).get(n.parent)!).push(n.key);
    }
    if (!depts.has(n.department)) err(`${n.key}: onbekende afdeling`);
    if (n.owner) {
      const u = users.get(n.owner);
      if (!u) err(`${n.key}: eigenaar ${n.owner} is geen gebruiker`);
      else if (u.role !== "manager") err(`${n.key}: eigenaar ${n.owner} heeft geen own-rechten (geen manager)`);
      else if (u.department !== n.department) err(`${n.key}: eigenaar ${n.owner} hoort niet bij afdeling ${n.department}`);
    }
    if (n.level === "proces" && !n.owner) err(`${n.key}: proces zonder eigenaar`);
    if (n.performer && !users.has(n.performer) && !agents.has(n.performer)) err(`${n.key}: uitvoerder ${n.performer} is geen mens of agent`);
    if (n.flow_kind === "decision" && n.level !== "taak") err(`${n.key}: beslispunt alleen op taakniveau`);
    if (n.lane === "side" && n.level !== "taak" && n.level !== "stap") err(`${n.key}: zijtak alleen voor taak/stap`);
  }

  // 4. Flow: takken, parallel, afhankelijkheden, kringen
  const sibling = (a: string, b: string) => !!nodes.get(a)?.parent && nodes.get(a)!.parent === nodes.get(b)?.parent;
  const edges = new Map<string, Set<string>>();
  const edge = (a: string, b: string) => (edges.get(a) ?? edges.set(a, new Set()).get(a)!).add(b);
  for (const [parent, kids] of children) {
    const main = kids.filter((k) => nodes.get(k)!.lane !== "side");
    for (let i = 0; i + 1 < main.length; i++) edge(main[i], main[i + 1]);
    void parent;
  }
  for (const b of pack.flow.branches) {
    const n = nodes.get(b.node);
    if (!n) { err(`tak: onbekende knoop ${b.node}`); continue; }
    if (n.flow_kind !== "decision") err(`tak op ${b.node}: geen beslispunt`);
    if (b.kind === "node") {
      if (!b.target || !nodes.has(b.target)) err(`tak ${b.node}: doel ${b.target} bestaat niet`);
      else if (!sibling(b.node, b.target) || b.target === b.node) err(`tak ${b.node}: doel moet broer/zus zijn`);
      else edge(b.node, b.target);
    }
    if (b.kind === "end" && !b.end_label) err(`tak ${b.node}: einde zonder label`);
  }
  for (const n of pack.library.nodes) if (n.flow_kind === "decision" && !pack.flow.branches.some((b) => b.node === n.key)) err(`${n.key}: beslispunt zonder takken`);
  for (const p of pack.flow.parallel) if (!sibling(p.node, p.with)) err(`parallel ${p.node}/${p.with}: geen broers/zussen`);
  for (const d of pack.flow.dependencies) if (!sibling(d.node, d.after)) err(`afhankelijkheid ${d.node}/${d.after}: geen broers/zussen`);
  for (const d of pack.flow.dependencies) edge(d.after, d.node);
  // Een zijtak keert terug naar de hoofdlijn: zijtak -> eerstvolgende hoofdtaak telt als pijl (voor de kringcheck).
  const state = new Map<string, number>();
  const visit = (k: string): boolean => {
    state.set(k, 1);
    for (const nx of edges.get(k) ?? []) {
      const s = state.get(nx);
      if (s === 1) return true;
      if (!s && visit(nx)) return true;
    }
    state.set(k, 2); return false;
  };
  for (const k of edges.keys()) if (!state.get(k) && visit(k)) { err(`kring in de flow bij ${k}`); break; }

  // 5. Verbanden
  const linkEnds = new Set<string>([...nodes.keys(), ...refItems, ...(pack.landscape?.systems.map((s) => s.key) ?? []), ...(pack.landscape?.data_objects.map((o) => o.key) ?? [])]);
  for (const [i, c] of pack.reference.cabinets.entries()) if (c.category && c.category !== "architecture") err(`kast ${c.key}: onbekende categorie ${c.category}`); else void i;
  const kinds = new Set(pack.link_kinds);
  const seenL = new Set<string>();
  for (const l of pack.links) {
    if (!kinds.has(l.kind)) err(`verband ${l.from}->${l.to}: soort ${l.kind} niet in link_kinds`);
    if (!linkEnds.has(l.from) || !linkEnds.has(l.to)) err(`verband ${l.from}->${l.to}: onbekend eindpunt`);
    if (l.from === l.to) err(`verband op zichzelf: ${l.from}`);
    if (pack.landscape) linkRules(pack, l, nodes, err);
    const id = `${l.from}|${l.to}|${l.kind}`; if (seenL.has(id)) err(`dubbel verband ${id}`); seenL.add(id);
  }

  // 6. Richtlijnen
  for (const i of pack.reference.items) {
    if (!cabinets.has(i.cabinet)) err(`richtlijn ${i.key}: onbekende kast`);
    const u = users.get(i.owner); if (!u || u.role !== "manager") err(`richtlijn ${i.key}: eigenaar is geen manager`);
  }

  // 7. Systeemlandschap
  if (pack.landscape) validateLandscape(pack, opts.catalog, users, err, warnings);

  // 8. Geen echte namen
  const json = JSON.stringify(pack).toLowerCase();
  for (const w of opts.forbidden ?? FORBIDDEN) if (new RegExp(`(^|[^a-z0-9])${w.toLowerCase().replace(/[.]/g, "\\.")}([^a-z0-9]|$)`).test(json)) err(`verboden woord in pakket: ${w}`);
  if (/\[invullen\]/i.test(pack.company.name) === false && pack.company.name.trim() === "") err("bedrijfsnaam ontbreekt");

  // 9. Stoplichtverdeling (alleen vanaf genoeg processen)
  const procs = pack.library.nodes.filter((n) => n.level === "proces");
  const col = { green: 0, orange: 0, red: 0 };
  for (const p of procs) {
    const hasTasks = (children.get(p.key) ?? []).length > 0;
    const due = p.review_due ? relDays(p.review_due) : NaN;
    if (!hasTasks || !(due >= 0)) col.red++; else if (due <= 14) col.orange++; else col.green++;
  }
  const t = pack.targets;
  if (procs.length >= t.min_processes) {
    for (const c of ["green", "orange", "red"] as const) {
      const share = col[c] / procs.length;
      if (Math.abs(share - t[c]) > t.tolerance) err(`stoplicht ${c}: ${(share * 100).toFixed(0)}% valt buiten ${(t[c] * 100).toFixed(0)}% ± ${(t.tolerance * 100).toFixed(0)}`);
    }
  } else warnings.push(`verdeling niet getoetst (minder dan ${t.min_processes} processen)`);

  // 10. Haakjes
  const refs = (pack.demo_hooks as { refs?: string[] }).refs ?? [];
  for (const k of refs) if (!linkEnds.has(k) && !users.has(k)) err(`demo_hooks verwijst naar onbekende sleutel ${k}`);

  // 11. Activiteit: voorstellen, leveringen en AI-regels verwijzen naar bestaande sleutels
  const act = pack.activity ?? {};
  const pkeys = new Set((act.proposals ?? []).map((p) => p.key));
  for (const p of act.proposals ?? []) {
    if (!nodes.has(p.target)) err(`voorstel ${p.key}: doel ${p.target} bestaat niet`);
    if (p.proposer !== "ai" && !users.has(p.proposer)) err(`voorstel ${p.key}: indiener ${p.proposer} onbekend`);
    if (p.visible_to && !users.has(p.visible_to)) err(`voorstel ${p.key}: beoordelaar ${p.visible_to} onbekend`);
    if (p.conflicts_with && !pkeys.has(p.conflicts_with)) err(`voorstel ${p.key}: conflict met onbekend voorstel ${p.conflicts_with}`);
    if (p.kind === "order") { for (const k of [p.change.move, p.change.after]) if (!k || nodes.get(k)?.parent !== p.target) err(`voorstel ${p.key}: volgorde-wijziging ${k} is geen kind van ${p.target}`); }
    else if (!p.change.text && !p.change.title) err(`voorstel ${p.key}: wijziging zonder tekst`);
  }
  for (const d of act.deliveries ?? []) {
    if (!users.has(d.user)) err(`levering '${d.question}': gebruiker ${d.user} onbekend`);
    for (const k of d.items) if (!linkEnds.has(k)) err(`levering '${d.question}': onbekend item ${k}`);
    if (!(relDays(d.at) <= 0)) err(`levering '${d.question}': tijd ${d.at} ongeldig`);
  }
  for (const r of act.ai_rules ?? []) if (!linkEnds.has(r.item)) err(`AI-regel: onbekend item ${r.item}`);
  const up = (pack.demo_hooks as { upload_document?: { target: string; text: string } }).upload_document;
  if (up && (!nodes.has(up.target) || !up.text.trim())) err("uploaddocument: doel onbekend of tekst leeg");

  const count = (l: number) => pack.library.nodes.filter((n) => n.level === (["afdeling", "proces", "taak", "stap"] as const)[l]).length;
  return { errors, warnings, stats: {
    afdelingen: count(0), processen: count(1), taken: count(2), stappen: count(3), gebruikers: users.size, verbanden: pack.links.length,
    systemen: pack.landscape?.systems.length ?? 0, koppelingen: pack.links.filter((l) => l.kind === KIND_EXCHANGE).length,
    voorstellen: (act.proposals ?? []).length, leveringen: (act.deliveries ?? []).length, groen: col.green, oranje: col.orange, rood: col.red,
  } };
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** Regels per verbandsoort uit docs/schema.md; andere attributen of eindpunten weigert de database ook. */
function linkRules(pack: Pack, l: Pack["links"][number], nodes: Map<string, { level: string }>, err: (m: string) => void) {
  const L = pack.landscape!;
  const systems = new Set(L.systems.map((s) => s.key)), objs = new Set(L.data_objects.map((o) => o.key));
  const a = l.attributes, id = `${l.kind} ${l.from}->${l.to}`;
  if (l.kind === KIND_EXCHANGE) {
    if (!systems.has(l.from) || !systems.has(l.to)) err(`${id}: beide kanten moeten systemen zijn`);
    if (!isObj(a)) { err(`${id}: attributen ontbreken`); return; }
    if (a.direction !== "one_way" && a.direction !== "two_way") err(`${id}: richting ongeldig`);
    if (!Array.isArray(a.data_objects) || !a.data_objects.length) err(`${id}: geen dataobjecten`);
    else for (const o of a.data_objects) if (!objs.has(String(o))) err(`${id}: dataobject ${o} onbekend`);
    if (!FREQUENCIES.includes(String(a.frequency))) err(`${id}: frequentie '${a.frequency}' ongeldig`);
    if (!TECHNIQUES.includes(String(a.technique))) err(`${id}: techniek '${a.technique}' ongeldig`);
    if (a.middleware !== undefined && typeof a.middleware !== "string") err(`${id}: middleware moet tekst zijn`);
    const extra = Object.keys(a).filter((k) => !["direction", "data_objects", "frequency", "technique", "middleware"].includes(k));
    if (extra.length) err(`${id}: onbekende attributen ${extra.join(",")}`);
  } else if (l.kind === KIND_USES) {
    if (nodes.get(l.from)?.level !== "taak") err(`${id}: van-kant moet een taak zijn`);
    if (!systems.has(l.to)) err(`${id}: naar-kant moet een systeem zijn`);
    if (a !== undefined && Object.keys(a).length) err(`${id}: geen attributen toegestaan`);
  } else if (l.kind === KIND_MAINTAINS) {
    if (nodes.get(l.from)?.level !== "proces") err(`${id}: van-kant moet een proces zijn`);
    if (!objs.has(l.to)) err(`${id}: naar-kant moet een dataobject zijn`);
    if (!isObj(a) || (a.action !== "create" && a.action !== "update") || Object.keys(a).length !== 1) err(`${id}: action moet create of update zijn (geen 'reads')`);
  }
}

function validateLandscape(pack: Pack, catalog: CatalogEntry[] | undefined, users: Map<string, unknown>, err: (m: string) => void, warn: string[]) {
  const L = pack.landscape!;
  const sys = new Map(L.systems.map((s) => [s.key, s]));
  const dups = (w: string, ks: string[]) => { if (new Set(ks).size !== ks.length) err(`dubbele ${w}-sleutel in landschap`); };
  dups("systeem", L.systems.map((s) => s.key)); dups("dataobject", L.data_objects.map((o) => o.key));
  if (!pack.reference.cabinets.some((c) => c.key === L.cabinet.key && c.category === "architecture")) err("architectuurkast ontbreekt in reference.cabinets (categorie architecture)");
  for (const k of [KIND_EXCHANGE, KIND_USES, KIND_MAINTAINS]) if (!pack.link_kinds.includes(k)) err(`link_kinds mist ${k}`);
  const cat = catalog ? new Map(catalog.map((c) => [c.name, c])) : null;
  const touched = new Set<string>();
  for (const l of pack.links) {
    if (l.kind === KIND_EXCHANGE) { touched.add(l.from); touched.add(l.to); if (l.from === l.to) err(`koppeling ${l.from}: systeem naar zichzelf`); }
    if (l.kind === KIND_USES) touched.add(l.to);
  }
  for (const s of L.systems) {
    if (!users.has(s.owner)) err(`systeem ${s.key}: eigenaar ${s.owner} is geen gebruiker`);
    if (!s.vendor) err(`systeem ${s.key}: leverancier ontbreekt`);
    if (!s.role) err(`systeem ${s.key}: rol ontbreekt`);
    if (!s.hosting) err(`systeem ${s.key}: hosting ontbreekt`);
    if (typeof s.eu !== "boolean") err(`systeem ${s.key}: eu moet waar/onwaar zijn`);
    if (!LAYERS.includes(s.layer)) err(`systeem ${s.key}: laag '${s.layer}' ongeldig (${LAYERS.join("|")})`);
    if (!SYSTEM_STATUSES.includes(s.status)) err(`systeem ${s.key}: status '${s.status}' ongeldig (${SYSTEM_STATUSES.join("|")})`);
    if (s.catalog_name && cat && !cat.has(s.catalog_name)) err(`systeem ${s.key}: '${s.catalog_name}' staat niet in de connectie-catalogus`);
    if (!touched.has(s.key)) warn.push(`systeem ${s.key} zonder koppeling of taakgebruik`);
  }
  for (const o of L.data_objects) {
    if (!users.has(o.owner)) err(`dataobject ${o.key}: eigenaar ontbreekt of onbekend`);
    if (!sys.has(o.source_system)) err(`dataobject ${o.key}: bronsysteem ${o.source_system} onbekend`);
    if (!o.description) err(`dataobject ${o.key}: omschrijving ontbreekt`);
  }
  // NordStyr zelf: precies één (items.is_nordstyr), met minstens één Capture- en één Deliver-koppeling uit de catalogus.
  const self = L.systems.filter((s) => s.is_nordstyr);
  if (self.length !== 1) { err(`landschap moet precies één NordStyr-systeem hebben (nu ${self.length})`); return; }
  if (!cat) { warn.push("catalogus niet meegegeven: NordStyr-koppelingen niet getoetst"); return; }
  const dirs = new Set<string>();
  for (const l of pack.links) {
    if (l.kind !== KIND_EXCHANGE) continue;
    const other = l.from === self[0].key ? sys.get(l.to) : l.to === self[0].key ? sys.get(l.from) : null;
    const c = other?.catalog_name ? cat.get(other.catalog_name) : undefined;
    if (c) dirs.add(c.dir);
  }
  if (!dirs.has("capture")) err("NordStyr mist een koppeling met een Capture-tool uit de catalogus");
  if (!dirs.has("deliver")) err("NordStyr mist een koppeling met een Deliver-tool uit de catalogus");
}
