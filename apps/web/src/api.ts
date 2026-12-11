// Dunne client voor de NordStyr-API. Alle data loopt hierlangs; de webapp kent geen database.
import { accessToken } from "./auth";

export const apiBase = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:8787";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await accessToken();
  const form = init.body instanceof FormData;   // bestandsupload: browser zet zelf het content-type
  const res = await fetch(apiBase + path, {
    method: init.method ?? "GET",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(init.body !== undefined && !form ? { "content-type": "application/json" } : {}) },
    body: init.body === undefined ? undefined : form ? init.body as FormData : JSON.stringify(init.body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { message?: string; error?: string }).message ?? (data as { error?: string }).error ?? res.statusText);
  return data as T;
}

/** Bestand downloaden via de API (met token), daarna als download aanbieden. */
export async function download(path: string, fileName: string) {
  const token = await accessToken();
  const res = await fetch(apiBase + path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new ApiError(res.status, res.status === 404 ? "not_found" : res.statusText);
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: fileName });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type Me = { id: string; email: string; display_name: string | null; roles: { role: string; department: string | null; level: string | null }[];
  can: { access_manage: boolean; users_manage: boolean; tenant_settings?: boolean; audit_read?: boolean; reference_owner?: boolean } };
export type Item = { id: string; title: string; level?: string | null; position?: number;
  status?: "draft" | "proposed" | "published" | "review_due"; version?: number | null; owner?: string | null; department?: string | null; updated_at?: string };
/** Kruimelpad: van boven naar beneden, tot zover de gebruiker mag zien. */
export type Crumb = { id: string; title: string; level: string; position: number };
/** Vaste ladder: 1 Kennisbank, 2 Kast, 3 Proces, 4 Taak, 5 Stap (namen per tenant). */
export type LevelType = { id: string; name: string; position: number };
export type Source = { id?: string; system: string; label: string; ref: string };
/** Eigenaar (altijd een mens) en uitvoerder (collega of AI-agent); via = niveau waarvan geërfd, null = eigen. */
export type Person = { kind: "user" | "agent"; id: string; name: string | null; via: string | null };
export type People = { owner: Person | null; performer: Person | null };
/** AI-agent: benoemde AI-uitvoerder (Instellingen > AI-agents). */
export type Agent = { id: string; name: string; description: string | null; model: string | null; status: "active" | "retired"; created_at: string };
export type Page = Item & { people?: People; version: number | null; content: Record<string, unknown> | null; owner?: string | null; path?: string[]; trail?: Crumb[]; sources?: Source[] };
export type Version = { version: number; status: "draft" | "proposed" | "published" | "superseded" | "rejected"; content: Record<string, unknown>;
  note?: string | null; review_note?: string | null; source_name?: string | null;
  created_at: string; created_by: string | null };
export type MyRight = { read: boolean; contribute: boolean; own: boolean };

/** Uiterlijk van een pijl in de schema-editor (alleen weergave): label, vaste kanten, één knikpunt. */
export type FlowLook = { label?: string; from?: "t" | "r" | "b" | "l"; to?: "t" | "r" | "b" | "l"; bx?: number; by?: number } | null;
/** Procesvolgorde (GET /v1/library/nodes/:id/flow): taken van een Proces of stappen van een Taak, in volgorde. */
export type FlowBranch = { id: string; label: string; kind: "next" | "node" | "end"; target_id: string | null; end_label: string | null; look?: FlowLook };
export type FlowItem = { id: string; title: string; flow_kind: "task" | "decision"; flow_lane: "main" | "side"; flow_parallel: boolean; x?: number | null; y?: number | null;
  look?: FlowLook; readiness: "ready" | "waiting" | "gap" | null; people?: People; depends_on: { id: string; node_id: string; title: string; look?: FlowLook }[]; branches: FlowBranch[] };
export type Flow = { id: string; title: string; position: number; can_edit: boolean; items: FlowItem[] };
