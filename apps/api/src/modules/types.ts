// Contracten voor vervangbare modules (besluit Guus 6 dec 2026: modulaire monoliet).
// Een module krijgt altijd een transactie met de RLS-context van de gebruiker; rechten regelt de database.
import type { Tx } from "../db.js";

export type Item = { id: string; title: string; level?: string | null; position?: number | null;
  // alleen in lijsten (/v1/nodes): voor de tabelweergave
  status?: "draft" | "proposed" | "published" | "review_due"; version?: number | null; owner?: string | null; department?: string | null; updated_at?: string };
/** Eén stap in het pad naar een item (kruimelpad), van boven naar beneden. */
/** Knoop voor de graaf (/v1/graph): neutraal, geen vorm-specifieke data. `group` = kleurhint (bijv. afdeling);
 *  ontbreekt hij, dan leidt de API hem af van de bovenste zichtbare voorouder via `parent_id`. */
export type GraphNode = { id: string; parent_id: string | null; type: string; title: string; group?: { id: string; name: string } | null };
export type Crumb = { id: string; title: string; level: string; position: number };
export type Source = { system: string; label: string; ref: string };
// Eigenaar (mens) en uitvoerder (mens of AI-agent) zoals getoond; via = niveau waarvan geërfd (null = eigen).
export type Person = { kind: "user" | "agent"; id: string; name: string | null; via: string | null };
export type People = { owner: Person | null; performer: Person | null };
export type Page = Item & { people?: People; process?: string; version: number | null; content: unknown; owner?: string | null; path?: string[]; trail?: Crumb[]; sources?: Source[] };

/** Eén laag van de methodiek van een governance-module. `has_flow`: items in deze laag hebben een plek in een
 *  procesverloop (volgorde, beslispunten); `org_wide`: laag voor organisatiebrede items; `children`: posities die eronder mogen. */
export type MethodLevel = { position: number; name: string; children: number[]; has_flow: boolean; org_wide: boolean };
export type Methodology = { module: string; levels: MethodLevel[] };

/** Waar een import op een doelpagina terechtkomt. `mode`: "create" = het hoofditem (proces) wordt onder de doelpagina
 *  aangemaakt, "children" = de taken komen direct onder de doelpagina. `levels` = [proces, taak, stap]: de laagnamen
 *  die het taalmodel in de prompt krijgt (uit de methodiek). */
export type ImportTarget = { mode: "create" | "children"; levels: [string, string, string] };

/** Governance-module: hoe een klant processen en kennis vastlegt (kennisbank nu; ISO, SQEME later). */
export interface GovernanceModule {
  code: string;
  /** Beschrijving van de methodiek van deze tenant: lagen, namen, toegestane kinderen en vlaggen. */
  describe(tx: Tx): Promise<Methodology>;
  /** Kinderen van een item, of de bovenste laag als parent ontbreekt. Alleen zichtbare items. */
  list(tx: Tx, parent?: string): Promise<Item[]>;
  /** Eén goedgekeurd item, of null als het niet bestaat of niet zichtbaar is (wordt 404). */
  get(tx: Tx, id: string): Promise<Page | null>;
  /** Zoeken in goedgekeurde inhoud; maximaal `limit` resultaten, zonder volledige inhoud. */
  search(tx: Tx, query: string, limit: number): Promise<Item[]>;
  /** Nieuwe versie als concept of voorstel (nooit gepubliceerd). Null als de gebruiker niet mag bijdragen (wordt 404). */
  addVersion(tx: Tx, id: string, content: Record<string, unknown>, status: "draft" | "proposed", note?: string | null):
    Promise<{ version: number; status: string } | null>;
  /** Meest relevante goedgekeurde pagina's voor een vraag (zoektermen), met inhoud, pad en eigenaar; zonder
   *  de ids in `exclude` (bijv. guardrails die al geleverd zijn). Alleen wat de gebruiker mag lezen. */
  relevant(tx: Tx, terms: string[], limit: number, exclude: string[]): Promise<Page[]>;
  /** Titels van goedgekeurde pagina's die de gebruiker mag lezen (diepste niveau eerst), als voorbeeldvragen. */
  suggestions?(tx: Tx, limit: number): Promise<string[]>;
  /** Positie in het proces als leesbare tekst, per Taak/Stap-id (andere ids ontbreken). Alleen zichtbare buren. */
  processText?(tx: Tx, ids: string[]): Promise<Map<string, string>>;
  /** Titels van items die de gebruiker mag zien; onzichtbare ids ontbreken in het resultaat. */
  titles(tx: Tx, ids: string[]): Promise<Map<string, string>>;
  /** Van de gegeven pagina's: welke hebben een open voorstel (status proposed) dat de gebruiker mag zien. */
  openProposals?(tx: Tx, ids: string[]): Promise<Map<string, { title: string; version: number }>>;
  /** Meldingen voor de bel (laatste 30 dagen, max 30), alleen wat de gebruiker mag zien; `unread` t.o.v. app.notification_state. */
  notifications?(tx: Tx): Promise<Notification[]>;
  /** Is de gebruiker ergens eigenaar? Geeft samen met access.manage toegang tot de keuzelijsten (/v1/directory). */
  ownsAnything?(tx: Tx): Promise<boolean>;
  /** Werkbak: openstaande voorstellen op items waarvan de gebruiker eigenaar is, oudste eerst. */
  proposals?(tx: Tx): Promise<Proposal[]>;
  /** Items waarvan de review verlopen is, voor wie eigenaar is. */
  reviewDue?(tx: Tx): Promise<ReviewDue[]>;
  /** Publiceert een concept/voorstel. Null als de gebruiker geen eigenaar is of de versie niet kan (wordt 404). */
  publish?(tx: Tx, id: string, version: number): Promise<{ version: number; status: string; reviewed_at: string } | null>;
  /** Wijst een voorstel af met reden. Null als niet eigenaar of geen voorstel (wordt 404). */
  reject?(tx: Tx, id: string, version: number, reason: string): Promise<{ version: number; status: string; review_note: string } | null>;
  /** Eigenaar bevestigt dat de gepubliceerde versie nog klopt. Null = 404. */
  confirmReview?(tx: Tx, id: string): Promise<{ version: number; reviewed_at: string } | null>;
  /** Govern-overzicht voor de gebruiker (alleen wat RLS toont): wachtende voorstellen, verlopen reviews, taken zonder
   *  gepubliceerde versie en voortgang per afdeling. */
  overview?(tx: Tx): Promise<GovernOverview>;
  /** Persoonlijke kennisgezondheid: taken (positie 4) waarvan de gebruiker eigenaar is. `ok` = gepubliceerd en review niet verlopen. */
  myHealth?(tx: Tx): Promise<{ total: number; ok: number; unwritten: number; overdue: number; gaps: { id: string; title: string }[] }>;
  /** Hoe vaak kennis van deze eigenaar (van wie dan ook) is geleverd: laatste 7 dagen en de 7 daarvoor. Alleen tellers. */
  deliveredCounts?(tx: Tx): Promise<{ now: number; before: number }>;
  /** Capture-overzicht: eigen bijdragen, recente imports en lege plekken (proces zonder taken, taak zonder stappen). */
  captureOverview?(tx: Tx): Promise<CaptureOverview>;
  /** Import: of en hoe de doelpagina een documentimport kan ontvangen. Null = niet mogelijk (wordt 400). */
  importTarget?(tx: Tx, id: string): Promise<ImportTarget | null>;
  /** Importvoorstel goedkeuren (eigenaar doelpagina), eventueel met aangepaste boom. Geeft de ids van de nieuwe
   *  hoofditems, of null als niet toegestaan of onbekend (wordt 404). */
  applyImport?(tx: Tx, proposalId: string, tree: unknown | null): Promise<string[] | null>;
  /** "Wie ziet wat": items met het hoogste recht van een gebruiker (access.manage). Titel null als de
   *  beheerder het item zelf niet mag zien. */
  /** Alle items die de gebruiker mag zien, als graafknopen (ladder via parent_id). */
  graph?(tx: Tx): Promise<GraphNode[]>;
  accessOf(tx: Tx, userId: string): Promise<{ id: string; title: string | null; permission: "read" | "contribute" | "own" }[]>;
}

/** Richtlijnen & bronnen-module: bedrijfsbrede kennis (HR, legal, compliance, merk) los van de governance-module.
 *  Geldt voor elk proces en gaat als guardrails vóór afdelingskennis naar AI. Alleen gepubliceerde inhoud. */
export interface ReferenceModule {
  code: string;
  /** Gepubliceerde onderwerpen met inhoud, pad (kast > onderwerp), eigenaar en bronnen. */
  guardrails(tx: Tx, limit: number): Promise<Page[]>;
  /** Eén gepubliceerd onderwerp, of null (wordt 404). */
  get(tx: Tx, id: string): Promise<Page | null>;
  /** Is de gebruiker eigenaar van een richtlijnengroep of onderwerp (beheert dan onder Instellingen)? */
  owns(tx: Tx): Promise<boolean>;
  /** Onderwerpen als graafknopen, groep = richtlijnengroep. */
  graph?(tx: Tx): Promise<GraphNode[]>;
  /** Titels van onderwerpen en documenten; onbekende ids ontbreken. */
  titles(tx: Tx, ids: string[]): Promise<Map<string, string>>;
  /** Meest relevante passages uit geüploade documenten (gelezen tekst) voor de zoektermen, hoogstens `limit`.
   *  `id` = document, `item_id` = onderwerp, `version` null (documenten hebben geen versies). */
  documentExcerpts?(tx: Tx, stems: string[], limit: number): Promise<DocumentPage[]>;
  /** Volledige gelezen tekst van één document (ingekort tot `maxChars`), of null (wordt 404). */
  document?(tx: Tx, id: string, maxChars: number): Promise<DocumentPage | null>;
}

export type DocumentPage = Page & { item_id: string; file_name: string; truncated?: boolean };

export type GovernOverview = {
  waiting: { id: string; title: string; version: number; created_at: string }[];
  review_due: { id: string; title: string; due_at: string }[];
  /** Het werkitem-niveau (bijv. Taak): aantal en aantal gepubliceerd. `label` is de naam van dat niveau. */
  items: { label: string; total: number; ready: number };
  gaps: { id: string; title: string; path: string | null }[];
  /** Groepering van de items (bijv. afdeling). */
  groups: { id: string; title: string; total: number; ready: number }[];
};

export type CaptureOverview = {
  imported: number;
  mine_waiting: { id: string; title: string; version: number; created_at: string }[];
  stale_drafts: { id: string; title: string; days: number }[];
  empty_total: number;
  empty: { id: string; title: string; level: string; action: "import" | "describe"; path: string | null }[];
};

export type Proposal = { node_id: string; title: string; version: number; note: string | null; created_at: string; created_by: string | null; published_version: number | null };
export type ReviewDue = { id: string; title: string; version: number; reviewed_at: string; due_at: string };

export type Notification = {
  kind: "proposal_new" | "review_due" | "proposal_rejected" | "proposal_approved";
  node_id: string | null; title: string | null; version: number; at: string; detail: string | null; actor: string | null; unread: boolean;
};
