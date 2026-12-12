// Mockbron in de vorm van het graafcontract (nepdata). Vervangen door de API-bron in een latere stap.
import type { GraphAnswer, GraphData, GraphEdge, GraphNode, GraphSource, NodeKind } from "./contract";
import { N } from "../i18n";

let seed = 7;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export function buildMockGraph(): GraphData {
  seed = 7;
  const nodes: GraphNode[] = [], edges: GraphEdge[] = [];
  const add = (id: string, kind: NodeKind, title: string, parent?: string, dep: string | null = null, hidden = false) => {
    nodes.push(hidden ? { id, kind: "hidden", department: null, title: null } : { id, kind, department: dep, title });
    if (parent) edges.push({ from: id, to: parent, kind: "part_of" });
  };
  const link = (from: string, to: string, kind = "refers_to") => edges.push({ from, to, kind });
  add("kMissie", "policy", "Missie en visie");
  for (const [id, t] of [["kInkoop", "Inkoopbeleid"], ["kService", "Servicebeleid"], ["kGov", "Governance en compliance"], ["kDuurz", "Duurzaamheidsbeleid"], ["kData", "Databeleid"]]) add(id, "policy", t, "kMissie");
  const depts: [string, string, string][] = [["dInkoop", "Inkoop", "kInkoop"], ["dCS", "Customer Service", "kService"], ["dFin", "Finance", "kGov"], ["dHR", "HR", "kMissie"], ["dSales", "Sales", "kMissie"], ["dIT", "IT", "kData"], ["dJur", "Juridisch", "kGov"], ["dOps", "Operations", "kDuurz"]];
  depts.forEach(([id, t, p]) => add(id, "department", t, p, id));
  // Inkoop
  add("pLev", "process", "Nieuwe leverancier onboarden", "dInkoop", "dInkoop");
  add("tBeoordeel", "task", "Leverancier beoordelen", "pLev", "dInkoop");
  add("sKvk", "step", "KvK-gegevens en risicocheck", "tBeoordeel", "dInkoop");
  add("sRef", "step", "Referenties opvragen", "tBeoordeel", "dInkoop");
  add("sScore", "step", "Scorekaart invullen", "tBeoordeel", "dInkoop");
  add("tContract", "task", "Raamovereenkomst afsluiten", "pLev", "dInkoop");
  add("sConcept", "step", "Concept contract laten toetsen", "tContract", "dInkoop");
  add("sTeken", "step", "Laten ondertekenen", "tContract", "dInkoop");
  add("hPrijs", "step", "", "tContract", null, true);
  add("tBestel", "task", "Eerste bestelling plaatsen", "pLev", "dInkoop");
  add("sOrder", "step", "Inkooporder aanmaken", "tBestel", "dInkoop");
  add("sGoed", "step", "Goedkeuring volgens drempel", "tBestel", "dInkoop");
  add("sBevestig", "step", "Orderbevestiging controleren", "tBestel", "dInkoop");
  // Customer Service
  add("pKlacht", "process", "Klacht afhandelen", "dCS", "dCS");
  add("tReg", "task", "Klacht registreren", "pKlacht", "dCS");
  add("sTicket", "step", "Ticket aanmaken in CRM", "tReg", "dCS");
  add("sCat", "step", "Categorie en urgentie bepalen", "tReg", "dCS");
  add("tOpl", "task", "Oplossing aanbieden", "pKlacht", "dCS");
  add("sRoot", "step", "Oorzaak vaststellen", "tOpl", "dCS");
  add("sComp", "step", "Compensatie volgens matrix", "tOpl", "dCS");
  add("sTerug", "step", "Klant terugbellen binnen 1 werkdag", "tOpl", "dCS");
  add("tEsc", "task", "Escaleren", "pKlacht", "dCS");
  add("sEsc", "step", "Overdragen aan teamlead", "tEsc", "dCS");
  add("hKlant", "step", "", "tReg", null, true);
  // Juridisch
  add("pToets", "process", "Contracttoets", "dJur", "dJur");
  add("tToets", "task", "Internationale contracten toetsen", "pToets", "dJur");
  add("sTransfer", "step", "Doorgifte buiten de EU beoordelen", "tToets", "dJur");
  // Richtlijnen & bronnen (los van de ladder, verwijzen naar de plek waar ze gelden)
  const rls: [string, string, string][] = [["rlVoorw", "Algemene inkoopvoorwaarden", "pLev"], ["rlDrempel", "Inkoopdrempels en mandaten", "tBestel"], ["rlSanctie", "Sanctie- en integriteitscheck", "tBeoordeel"], ["rlAvg", "Verwerkersovereenkomst (AVG)", "tContract"], ["rlERP", "Bron: ERP-leveranciersstamdata", "sOrder"], ["rlTone", "Tone of voice richtlijn", "pKlacht"], ["rlGar", "Garantievoorwaarden", "pKlacht"], ["rlComp", "Compensatiematrix", "sComp"], ["rlSla", "Bron: servicedesk-systeem", "tReg"]];
  rls.forEach(([id, t, to]) => { add(id, "guideline", t); link(to, id, "governed_by"); });
  const pPool = ["Offerte opstellen", "Contract verlengen", "Facturen controleren", "Medewerker onboarden", "Maandrapportage", "Kwartaalreview", "Auditvoorbereiding", "Incident afhandelen", "Budget bewaken", "Retour verwerken", "Account overdragen", "Release plannen", "Verlof regelen", "Vendor review"];
  const tPool = ["Gegevens verzamelen", "Goedkeuring vragen", "Controleren", "Archiveren", "Communiceren", "Plannen", "Registreren", "Evalueren", "Overdragen", "Rapporteren"];
  const sPool = ["Formulier invullen", "Mail versturen", "Dossier bijwerken", "Collega raadplegen", "Checklist doorlopen", "Besluit vastleggen", "Bijlage toevoegen", "Termijn bewaken", "Status melden", "Akkoord ophalen", "Gegevens controleren", "Notitie maken"];
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  let f = 0;
  for (const [d] of depts) {
    const np = d === "dInkoop" || d === "dCS" ? 4 : 6;
    for (let i = 0; i < np; i++) {
      const p = `fp${f++}`; add(p, "process", pick(pPool), d, d);
      for (let j = 0, nt = 2 + Math.floor(rnd() * 3); j < nt; j++) {
        const t = `ft${f++}`; add(t, "task", pick(tPool), p, d);
        for (let k = 0, ns = 2 + Math.floor(rnd() * 3); k < ns; k++) {
          const s = `fs${f++}`;
          if ((d === "dHR" || d === "dFin") && rnd() < 0.45) add(s, "step", "", t, null, true); else add(s, "step", pick(sPool), t, d);
        }
      }
    }
  }
  const procs = nodes.filter((n) => n.kind === "process");
  for (let i = 0; i < 14; i++) { const id = `fr${i}`; add(id, "guideline", pick(["Huisstijlgids", "Beleid informatiebeveiliging", "Reisbeleid", "Gedragscode", "Bron: CRM-velden", "Bewaartermijnen", "Privacyverklaring", "Bron: PIM-productdata"])); link(pick(procs).id, id, "governed_by"); }
  const steps = nodes.filter((n) => n.kind === "step");
  const parentOf = new Map(edges.filter((e) => e.kind === "part_of").map((e) => [e.from, e.to]));
  for (let i = 0; i < 70; i++) { const a = pick(steps), b = pick(steps); if (a !== b && parentOf.get(a.id) !== parentOf.get(b.id)) link(a.id, b.id, pick(["refers_to", "refers_to", "depends_on", "delivers_to"])); }
  for (let i = 0; i < 24; i++) { const a = pick(procs), b = pick(procs); if (a !== b) link(a.id, b.id, pick(["depends_on", "delivers_to", "refers_to"])); }
  link("sTransfer", "rlAvg", "conflicts_with");
  return { nodes, edges };
}

// Voorbeeldvragen met een vast pad. Titels en stappen zijn demoteksten (NL = sleutel, EN in i18n/en/govern.ts).
const Q: { q: string; kw: string[]; used: string[]; sources: string[]; hidden: number; title: string; steps: string[] }[] = [
  { q: N("Hoe bestel ik bij een nieuwe leverancier?"), kw: ["leverancier", "bestel", "order", "inkoop", "supplier"],
    used: ["kMissie", "kInkoop", "dInkoop", "pLev", "rlVoorw", "tBeoordeel", "sKvk", "rlSanctie", "tContract", "rlAvg", "tBestel", "sOrder", "sGoed", "rlDrempel"],
    sources: ["rlVoorw", "sKvk", "rlSanctie", "rlAvg", "rlDrempel", "sOrder", "sGoed"], hidden: 1, title: N("Een nieuwe leverancier bestellen"),
    steps: [N("Beoordeel de leverancier: KvK-gegevens en risicocheck, plus de sanctie- en integriteitscheck."), N("Sluit een raamovereenkomst af op basis van de algemene inkoopvoorwaarden. Laat bij persoonsgegevens een verwerkersovereenkomst tekenen."), N("Maak de inkooporder aan. Boven de mandaatgrens van jouw rol vraag je goedkeuring volgens de inkoopdrempels.")] },
  { q: N("Wat doe ik bij een klacht van een klant?"), kw: ["klacht", "klant", "compensatie", "complaint"],
    used: ["kMissie", "kService", "dCS", "pKlacht", "rlTone", "tReg", "sTicket", "sCat", "rlSla", "tOpl", "sComp", "rlComp", "sTerug", "rlGar"],
    sources: ["sTicket", "sCat", "sComp", "rlComp", "rlTone", "rlGar", "sTerug"], hidden: 1, title: N("Een klantklacht afhandelen"),
    steps: [N("Registreer de klacht als ticket in het CRM en bepaal categorie en urgentie."), N("Stel de oorzaak vast en kies de oplossing. Compensatie volgt de compensatiematrix en de garantievoorwaarden."), N("Bel de klant terug binnen één werkdag, in de tone of voice van NordStyr. Lukt het niet, draag het over aan de teamlead.")] },
  { q: N("Mag ik een leverancier buiten de EU kiezen?"), kw: ["buiten", "eu", "land", "buitenland", "juridisch", "avg"],
    used: ["kMissie", "kInkoop", "kGov", "dInkoop", "dJur", "pLev", "pToets", "tBeoordeel", "rlSanctie", "tToets", "tContract", "sTransfer", "rlAvg"],
    sources: ["rlSanctie", "rlAvg", "sTransfer", "tBeoordeel", "pToets"], hidden: 1, title: N("Een leverancier buiten de EU kiezen"),
    steps: [N("Kan, maar niet zonder toets: laat Juridisch de doorgifte buiten de EU beoordelen."), N("Doorloop de sanctie- en integriteitscheck vóór je het contract opstelt."), N("Gaan er persoonsgegevens naar de leverancier, dan is een verwerkersovereenkomst verplicht.")] },
];

/** Mockbron: antwoordt alleen op de drie voorbeeldvragen (trefwoorden). Teksten worden door de pagina vertaald. */
export const mockSource: GraphSource = {
  load: async () => buildMockGraph(),
  suggestions: () => Q.map((x) => x.q),
  ask: async (question) => {
    const v = question.toLowerCase();
    let best: (typeof Q)[number] | null = null, score = 0;
    for (const x of Q) { const s = x.kw.filter((k) => v.includes(k)).length + (x.q === question ? 99 : 0); if (s > score) { score = s; best = x; } }
    if (!best) return null;
    return { question: best.q, title: best.title, steps: best.steps, used: best.used, sources: best.sources, hiddenCount: best.hidden } satisfies GraphAnswer;
  },
};
