// Dunne client voor de demo-endpoints van het platform (/platform/demo). Eén plek: contract aanpassen = alleen dit bestand.
import { api } from "./api";

export type DemoSet = { code: string; name: string; description?: string; counts?: { processes: number; tasks: number; steps: number } };
export type DemoTenant = { id: string; name: string; loaded_set: string | null; loaded_at: string | null; loading?: boolean };
export type DemoEvent = { id: number | string; tenant_name: string; action: string; set_code: string | null; rows_deleted: number | null; created_at: string; actor?: string | null };
export type DemoOverview = { sets: DemoSet[]; tenants: DemoTenant[]; events: DemoEvent[] };
export type LoadProgress = { phase: string; done: number; total: number; finished: boolean };

export const demoOverview = () => api<DemoOverview>("/platform/demo");
export const demoCreate = (name: string, adminEmail: string) =>
  api<{ id: string }>("/platform/demo/tenants", { method: "POST", body: { name, adminEmail } });
export const demoBaseline = (id: string) => api(`/platform/demo/tenants/${id}/baseline`, { method: "POST" });
export const demoReset = (id: string, confirmName: string) =>
  api(`/platform/demo/tenants/${id}/reset`, { method: "POST", body: { confirmName } });

/** Laadt een set in stappen: eerst starten, dan stap-calls tot klaar. Meldt na elke stap de voortgang. */
export async function demoLoad(id: string, set: string, onProgress: (p: LoadProgress) => void, signal?: { stop: boolean }) {
  let p = await api<LoadProgress>(`/platform/demo/tenants/${id}/load`, { method: "POST", body: { set } });
  onProgress(p);
  while (!p.finished) {
    if (signal?.stop) return;
    p = await api<LoadProgress>(`/platform/demo/tenants/${id}/load/step`, { method: "POST" });
    onProgress(p);
  }
}
