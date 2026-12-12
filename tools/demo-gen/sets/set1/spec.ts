// Set 1: fictief installatie- en servicebedrijf (~500 processen, ~4.000 taken, ~15.000 stappen). Zie README.
// Sleutelprocessen met eigen tekst staan in key-*.ts, de rest komt uit sjablonen (types x onderwerpen).
import type { DeptSpec, Spec } from "../../src/spec.ts";
import voorbeeld from "../voorbeeld/spec.ts";
import { types } from "./dsl.ts";
import { service } from "./key-service.ts";
import { ops } from "./key-ops.ts";
import { cabinets, items } from "./reference.ts";
import { activity } from "./activity.ts";
import { retourUpload } from "./upload.ts";

/** Fictieve bedrijfsnaam: één plek. Controleer in KvK/merkenregister voor gebruik naar buiten. */
export const COMPANY_NAME = "[invullen]";

const L = (a: string[]) => a;
const dept = (key: string, name: string, people: number, fill: number, subjects: string[], systems: string[], objects: DeptSpec["objects"], extra: Partial<DeptSpec> = {}): DeptSpec =>
  ({ key, name, people, fill, subjects, systems, objects, processes: [], ...extra });

const departments: DeptSpec[] = [
  dept("svc", "Service en onderhoud", 12, 70, L(["storingen", "contracten", "onderdelen", "klachten", "installaties", "garanties", "retouren", "spoedmeldingen", "meetwaarden", "serviceplannen", "werkbonnen", "bereikbaarheid", "klantafspraken", "opleveringen"]),
    L(["fsm", "crm", "tickets", "klantportaal", "iot"]), [["klant", "update"], ["werkorder", "create"], ["installatie", "update"]],
    { processes: [["Retourafhandeling", "afhandeling"]], weak: true }),
  dept("proj", "Projecten en installatie", 7, 55, L(["offertetrajecten", "bouwplaatsen", "oplevering", "onderaannemers", "meerwerk", "materialen", "tekeningen", "keuringen", "projectbudgetten", "planningen", "risico's", "vergunningen", "projectdossiers", "inregeling"]),
    L(["planning", "fsm", "erp"]), [["installatie", "create"], ["werkorder", "create"]]),
  dept("sales", "Verkoop en offertes", 6, 40, L(["leads", "offertes", "contracten", "prijslijsten", "kortingen", "tenders", "klantbezoeken", "verlengingen", "referenties", "marktgegevens", "partners", "klantsegmenten", "accountplannen", "beurzen"]),
    L(["crm", "erp", "mail"]), [["klant", "update"]]),
  dept("kcc", "Klantenservice", 6, 45, L(["telefoontjes", "e-mails", "chatvragen", "klantgegevens", "afspraken", "wijzigingen", "bereikbaarheid", "kennisartikelen", "feedback", "tevredenheid", "portaalvragen", "doorverbindingen", "verzoeken", "meldingen"]),
    L(["tickets", "crm", "klantportaal"]), [["klant", "update"]]),
  dept("plan", "Planning en werkvoorbereiding", 5, 35, L(["weekplanning", "routes", "capaciteit", "verlof", "spoedwerk", "onderaannemers", "werkorders", "voertuigen", "gereedschap", "uitloop", "pieken", "regio's", "opleidingsdagen", "feestdagen"]),
    L(["planning", "fsm", "iot"]), [["werkorder", "update"]], { weak: true }),
  dept("inkoop", "Inkoop en logistiek", 6, 45, L(["leveranciers", "voorraad", "transport", "bestellingen", "retourzendingen", "raamcontracten", "prijsafspraken", "magazijn", "leverbetrouwbaarheid", "verpakking", "goederenontvangst", "bestelwagens", "afval", "inventaris"]),
    L(["erp", "wms", "inkoopportaal"]), [["product", "update"], ["leverancier", "update"], ["bestelling", "create"]]),
  dept("fin", "Finance", 6, 45, L(["facturatie", "debiteuren", "crediteuren", "afsluiting", "budgetten", "belasting", "bankzaken", "activa", "voorzieningen", "kostenplaatsen", "reiskosten", "verzekeringen", "subsidies", "accountant"]),
    L(["erp", "facturatie", "bank"]), [["factuur", "create"]]),
  dept("hr", "HR en opleiding", 5, 35, L(["verzuim", "werving", "opleidingen", "functioneren", "arbeidsvoorwaarden", "contracten", "vertrek", "ondernemingsraad", "veiligheid personeel", "stages", "roosters", "loopbaan", "salarisadministratie", "welzijn"]),
    L(["hris", "iam"]), [["medewerker", "update"]], { confidential: true }),
  dept("kam", "KAM (kwaliteit, arbo, milieu)", 5, 40, L(["audits", "incidenten", "certificaten", "afval", "risico-inventarisaties", "gevaarlijke stoffen", "persoonlijke beschermingsmiddelen", "keuringen", "noodplannen", "milieuvergunningen", "klachten", "verbeteracties", "instructies", "meetinstrumenten"]),
    L(["kwaliteit", "dms"]), [["installatie", "update"], ["certificaat", "update"]], { weak: true }),
  dept("it", "IT en data", 5, 40, L(["accounts", "back-ups", "wijzigingen", "rapportages", "apparatuur", "licenties", "beveiliging", "koppelingen", "data-kwaliteit", "werkplekken", "netwerken", "leveranciers", "continuïteit", "applicaties"]),
    L(["iam", "bi", "mail", "jira"]), [["medewerker", "update"]]),
  dept("mgmt", "Directie en bedrijfsbureau", 5, 25, L(["contracten", "juridische vragen", "verzekeringen", "bestuur", "strategie", "overnames", "directiebesluiten", "klachtenregeling", "compliance", "vergunningen", "aandeelhouders", "beleidsstukken", "huisvesting", "bedrijfscontinuïteit"]),
    L(["dms", "rapport", "bi"]), [["document", "update"]]),
];

const spec: Spec = {
  ...voorbeeld,
  pack: "set1", version: 1, seed: "nordstyr-set1-installatie-1",
  company: { name: COMPANY_NAME, employees: 420, sites: 4 },
  targets: { green: 0.7, orange: 0.2, red: 0.1, tolerance: 0.08, min_processes: 100 },
  personas: [
    ...voorbeeld.personas,
    { key: "p.directie", name: "Wouter Lindeveer", dept: "mgmt", role: "manager", persona: "Directeur" },
  ],
  departments,
  keyProcesses: [...service, ...ops],
  processTypes: [
    { id: "afhandeling", label: "Afhandeling", tasks: types("Aanvraag ontvangen@;Gegevens controleren@;?Compleet?;~Ontbrekende gegevens opvragen;Inhoudelijk beoordelen@;Besluit vastleggen@;Betrokkenen informeren@;Dossier afsluiten") },
    { id: "registratie", label: "Registratie", tasks: types("Gegevens verzamelen;Dubbelen controleren@;Gegevens invoeren@;Invoer controleren;?Foutloos?;~Fouten corrigeren;Vrijgeven@;Eigenaar informeren") },
    { id: "beoordeling", label: "Beoordeling", tasks: types("Stukken voorbereiden;Criteria toetsen@;Afwijkingen vastleggen;?Binnen de grens?;~Tweede beoordelaar vragen;Advies opstellen;Advies bespreken;Besluit vastleggen@") },
    { id: "planning", label: "Planning", tasks: types("Behoefte bepalen;Capaciteit nagaan@;Concept plannen@;Afstemmen met betrokkenen;?Akkoord?;~Concept aanpassen;Planning vastleggen@;Planning communiceren;|Voortgang bewaken") },
    { id: "controle", label: "Controle", tasks: types("Controleplan klaarzetten;Steekproef trekken@;Controles uitvoeren@;?Alles in orde?;~Afwijking melden;Resultaat vastleggen@;Terugkoppelen;Verbetering opvolgen") },
    { id: "rapportage", label: "Rapportage", tasks: types("Gegevens ophalen@;Gegevens controleren;Cijfers samenstellen@;|Toelichting schrijven;Concept laten reviewen;?Akkoord?;~Concept herzien;Rapport publiceren@;Bespreken in overleg") },
    { id: "opvolging", label: "Opvolging", tasks: types("Melding opnemen@;Urgentie bepalen;?Reguliere melding?;~Direct opschalen;Actie toewijzen@;Actie uitvoeren@;Resultaat controleren;Oorzaak vastleggen@;Melder informeren") },
    { id: "inrichting", label: "Inrichting", tasks: types("Doel en scope bepalen;Eisen ophalen;Aanpak uitwerken;Risico's beoordelen;?Haalbaar?;~Alternatief uitwerken;Inrichten@;|Testen;Overdragen;Evalueren") },
    { id: "escalatie", label: "Escalatie", tasks: types("Signaal vastleggen;Impact inschatten;?Binnen mandaat?;~Naar leidinggevende;Maatregel bepalen;Maatregel uitvoeren@;Effect bewaken;Afsluiten en leren") },
    { id: "onderhoud", label: "Onderhoud", tasks: types("Verzoek ontvangen@;Voorraad nagaan@;?In voorraad?;~Onderdeel bestellen;Werk inplannen@;Uitvoeren@;Resultaat melden@;Vastleggen en afrekenen@") },
    { id: "communicatie", label: "Communicatie", tasks: types("Doelgroep bepalen;Boodschap opstellen;Intern laten reviewen;?Akkoord?;~Boodschap aanpassen;Verspreiden@;Reacties verzamelen;Opvolgen") },
    { id: "evaluatie", label: "Evaluatie", tasks: types("Gegevens verzamelen@;Terugblik plannen;Bespreken;Verbeterpunten vastleggen;Prioriteren;Acties toewijzen@;Voortgang bewaken;Afsluiten") },
  ],
  stepPhrases: L([
    "Gegevens bij {t} controleren", "Resultaat van {t} noteren", "Collega informeren over {t}", "Afwijking bij {t} melden", "{t} afronden in het systeem",
    "Afspraken voor {t} nalopen", "Aanvullende informatie voor {t} opvragen", "Voortgang van {t} bijwerken", "{t} voorleggen aan de eigenaar", "Bewijs van {t} bewaren",
  ]),
  reference: { cabinets, items },
  linkRules: [
    { kind: "feeds_into", count: 12, from: { dept: "inkoop" }, to: { dept: "svc" } },
    { kind: "feeds_into", count: 12, from: { dept: "svc" }, to: { dept: "fin" } },
    { kind: "feeds_into", count: 8, from: { dept: "sales" }, to: { dept: "proj" } },
    { kind: "feeds_into", count: 8, from: { dept: "proj" }, to: { dept: "plan" } },
    { kind: "depends_on", count: 10, from: { dept: "svc" }, to: { dept: "it" } },
    { kind: "depends_on", count: 8, from: { dept: "plan" }, to: { dept: "hr" } },
    { kind: "complies_with", count: 14, from: { dept: "svc" }, to: { cabinet: "k.wet" } },
    { kind: "complies_with", count: 8, from: { dept: "proj" }, to: { cabinet: "k.wet" } },
    { kind: "complies_with", count: 8, from: { dept: "inkoop" }, to: { cabinet: "k.fin" } },
    { kind: "complies_with", count: 8, from: { dept: "fin" }, to: { cabinet: "k.fin" } },
    { kind: "complies_with", count: 6, from: { dept: "hr" }, to: { cabinet: "k.hr" } },
    { kind: "complies_with", count: 6, from: { dept: "kcc" }, to: { cabinet: "k.merk" } },
    { kind: "conflicts_with", count: 3, from: { dept: "svc" }, to: { dept: "kam" } },
    { kind: "conflicts_with", count: 2, from: { dept: "plan" }, to: { dept: "inkoop" } },
    { kind: "see_also", count: 10, from: { dept: "kam" }, to: { dept: "hr" } },
    { kind: "see_also", count: 10, from: { dept: "kcc" }, to: { dept: "svc" } },
  ],
  gap: { dept: "svc", name: "Retourafhandeling" },
  activity,
  hooks: {
    refs: ["svc.retourafhandeling", "p.hoofdservice", "p.monteur", "r.goedkeur", "r.avg", "afd.hr"],
    gap: "svc.retourafhandeling",
    upload_document: retourUpload,
    persona_view: "p.monteur",
    bol_question: { persona: "p.hoofdservice", question: "Mag ik een retour van € 4.800 zelf goedkeuren?", expect: ["r.goedkeur", "svc.retourafhandeling"] },
    proposals_for: "p.hoofdservice",
    hr_confidential: { dept: "hr", persona_with_access: "p.hr", persona_without: "p.monteur" },
  },
};
export default spec;
