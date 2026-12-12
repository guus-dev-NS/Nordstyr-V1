import { createHash } from "node:crypto";

/** Seed uit tekst naar 32 bit, daarna mulberry32: klein, snel en overal gelijk. */
export function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  let a = h >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(a: readonly T[]): T => a[Math.floor(next() * a.length)],
    chance: (p: number) => next() < p,
  };
}
export type Rng = ReturnType<typeof rng>;

/** UUID v5 (RFC 4122, SHA-1): zelfde sleutel + namespace geeft altijd dezelfde id. De loader gebruikt de tenant-id als namespace. */
export function uuid5(name: string, namespace: string): string {
  const ns = Buffer.from(namespace.replace(/-/g, ""), "hex");
  const h = createHash("sha1").update(ns).update(name).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export const slug = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Relatieve tijd: "-45d", "+5d", "0d". De loader telt dit op bij het laadmoment. */
export const rel = (days: number) => `${days >= 0 ? "+" : "-"}${Math.abs(Math.round(days))}d`;
export const relDays = (r: string) => { const m = /^([+-])(\d+)d$/.exec(r); return m ? (m[1] === "-" ? -1 : 1) * Number(m[2]) : NaN; };
