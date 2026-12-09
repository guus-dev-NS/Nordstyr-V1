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

export type Me = { id: string; email: string; display_name: string | null; roles: { role: string; department: string | null; level: string | null }[];
  can: { access_manage: boolean; users_manage: boolean; tenant_settings?: boolean } };
export type Item = { id: string; title: string };
export type Page = Item & { version: number | null; content: Record<string, unknown> | null; owner?: string | null; path?: string[] };
export type Version = { version: number; status: "draft" | "proposed" | "published" | "superseded" | "rejected"; content: Record<string, unknown>;
  note?: string | null; review_note?: string | null;
  created_at: string; created_by: string | null };
export type MyRight = { read: boolean; contribute: boolean; own: boolean };
