// Contracten voor vervangbare modules (besluit Guus 6 dec 2026: modulaire monoliet).
// Een module krijgt altijd een transactie met de RLS-context van de gebruiker; rechten regelt de database.
import type { Tx } from "../db.js";

export type Item = { id: string; title: string };
export type Page = Item & { version: number | null; content: unknown; owner?: string | null; path?: string[] };

/** Governance-module: hoe een klant processen en kennis vastlegt (bibliotheek nu; ISO, SQEME later). */
export interface GovernanceModule {
  code: string;
  /** Kinderen van een item, of de bovenste laag als parent ontbreekt. Alleen zichtbare items. */
  list(tx: Tx, parent?: string): Promise<Item[]>;
  /** Eén goedgekeurd item, of null als het niet bestaat of niet zichtbaar is (wordt 404). */
  get(tx: Tx, id: string): Promise<Page | null>;
  /** Zoeken in goedgekeurde inhoud; maximaal `limit` resultaten, zonder volledige inhoud. */
  search(tx: Tx, query: string, limit: number): Promise<Item[]>;
  /** Nieuwe versie als concept of voorstel (nooit gepubliceerd). Null als de gebruiker niet mag bijdragen (wordt 404). */
  addVersion(tx: Tx, id: string, content: Record<string, unknown>, status: "draft" | "proposed", note?: string | null):
    Promise<{ version: number; status: string } | null>;
  /** "Wie ziet wat": items met het hoogste recht van een gebruiker (access.manage). Titel null als de
   *  beheerder het item zelf niet mag zien. */
  accessOf(tx: Tx, userId: string): Promise<{ id: string; title: string | null; permission: "read" | "contribute" | "own" }[]>;
}
