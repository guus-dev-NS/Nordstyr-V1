// Opslag van originele importbestanden (besluit Guus 9 dec 2026): EU, privé, prefix per tenant.
// Adapter zodat de opslag los van Supabase kan (bv. S3 in de EU bij een andere host).
export interface FileStore {
  put(path: string, bytes: Uint8Array, mime: string): Promise<void>;
  get(path: string): Promise<{ bytes: Uint8Array; mime: string } | null>;
  remove(path: string): Promise<void>;
}

/** Supabase Storage via REST met de secret key van de Edge-omgeving (bucket 'imports', geen publieke toegang). */
export function supabaseStore(url: string, key: { apikey: string; bearer?: string }, bucket = "imports", fetchFn: typeof fetch = fetch): FileStore {
  const at = (path: string) => `${url.replace(/\/$/, "")}/storage/v1/object/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`;
  const headers = { apikey: key.apikey, ...(key.bearer ? { authorization: `Bearer ${key.bearer}` } : {}) };
  return {
    async put(path, bytes, mime) {
      const res = await fetchFn(at(path), { method: "POST", headers: { ...headers, "content-type": mime, "x-upsert": "false" }, body: bytes as BodyInit });
      if (!res.ok) throw new Error(`opslag ${res.status}`);
    },
    async get(path) {
      const res = await fetchFn(at(path), { headers });
      if (res.status === 404 || res.status === 400) return null;
      if (!res.ok) throw new Error(`opslag ${res.status}`);
      return { bytes: new Uint8Array(await res.arrayBuffer()), mime: res.headers.get("content-type") ?? "application/octet-stream" };
    },
    async remove(path) { await fetchFn(at(path), { method: "DELETE", headers }).catch(() => undefined); },
  };
}

export function memoryStore(): FileStore & { files: Map<string, { bytes: Uint8Array; mime: string }> } {
  const files = new Map<string, { bytes: Uint8Array; mime: string }>();
  return { files, async put(p, bytes, mime) { files.set(p, { bytes, mime }); }, async get(p) { return files.get(p) ?? null; },
    async remove(p) { files.delete(p); } };
}

let override: FileStore | null | undefined;
/** Alleen voor tests: vervang de opslag. */
export const setFileStore = (s: FileStore | null | undefined) => { override = s; };

/** De opslag van deze omgeving, of null (lokaal zonder Storage: bestand wordt niet bewaard). */
export function fileStore(env: Record<string, string | undefined> = process.env, bucket = "imports"): FileStore | null {
  if (override !== undefined) return override;
  if (!env.SUPABASE_URL) return null;
  let secret: string | undefined;
  try { secret = env.SUPABASE_SECRET_KEYS ? (JSON.parse(env.SUPABASE_SECRET_KEYS) as Record<string, string>).default : undefined; } catch { /* leeg */ }
  if (secret) return supabaseStore(env.SUPABASE_URL, { apikey: secret }, bucket);
  if (env.SUPABASE_SERVICE_ROLE_KEY) return supabaseStore(env.SUPABASE_URL, { apikey: env.SUPABASE_SERVICE_ROLE_KEY, bearer: env.SUPABASE_SERVICE_ROLE_KEY }, bucket);
  return null;
}

export async function sha256Hex(bytes: Uint8Array) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}
