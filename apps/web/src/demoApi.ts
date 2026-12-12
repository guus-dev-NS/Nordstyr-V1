// Dunne client voor de demo-endpoints van het platform (/platform/demo). Eén plek: contract aanpassen = alleen dit bestand.
import { api } from "./api";

export type LoadStatus = "loading" | "failed" | "ready";
export type DemoTenant = { id: string; name: string; status: string; created_at: string; pack: string | null; version: number | null;
  load_status: LoadStatus | null; phase: number | null; finished_at: string | null; nodes: number | null };
export type DemoEvent = { id: number | string; tenant_name: string; action: string; set_code: string | null; rows_deleted: number | null; created_at: string };
export type PhaseProgress = { phase: number; name: string; done: number; total: number };
export type DemoStatus = { status: LoadStatus | "empty"; error?: string | null; phase?: number; phase_name?: string; phases?: PhaseProgress[]; pack?: string | null; finished_at?: string | null };

export const demoList = "/platform/demo";
export const demoEvents = "/platform/demo/events?limit=50";
export const demoCreate = (name: string, adminEmail: string) =>
  api<{ id: string }>("/platform/demo", { method: "POST", body: { name, adminEmail } });
export const demoUploadPack = (id: string, pack: unknown) => api<DemoStatus>(`/platform/demo/${id}/pack`, { method: "PUT", body: pack });
export const demoStep = (id: string) => api<DemoStatus>(`/platform/demo/${id}/step`, { method: "POST", body: { rows: 5000 } });
export const demoRestore = (id: string, confirmName: string) => api<DemoStatus>(`/platform/demo/${id}/restore`, { method: "POST", body: { confirmName } });
export const demoReset = (id: string, confirmName: string) => api(`/platform/demo/${id}/reset`, { method: "POST", body: { confirmName } });

/** Som van alle fases als percentage (0-100). */
export function demoPct(s: DemoStatus | null): number {
  const ps = s?.phases ?? [];
  const total = ps.reduce((a, p) => a + p.total, 0);
  return s?.status === "ready" ? 100 : total ? Math.min(100, Math.round((ps.reduce((a, p) => a + p.done, 0) / total) * 100)) : 0;
}

/** Roept step sequentieel aan tot ready of failed (nooit parallel). Meldt na elke stap de voortgang. */
export async function demoRun(id: string, first: DemoStatus | null, onProgress: (s: DemoStatus) => void, signal: { stop: boolean }) {
  let s = first ?? await demoStep(id);
  onProgress(s);
  while (s.status === "loading" && !signal.stop) { s = await demoStep(id); onProgress(s); }
  return s;
}
