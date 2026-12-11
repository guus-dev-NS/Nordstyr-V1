// Persoonlijke interfacevoorkeuren (per browser). Beheer: Instellingen > Systeem.
import { useSyncExternalStore } from "react";

export type Prefs = { theme: "light" | "dark" | "system"; density: "normal" | "compact"; lang: "nl" | "en"; start: string };
export const START_PAGES: Record<string, string> = { home: "Start", capture: "Capture", govern: "Govern", deliver: "Deliver" };
const KEY = "ns-prefs";
const DEFAULTS: Prefs = { theme: "light", density: "normal", lang: "nl", start: "home" };

const read = (): Prefs => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Prefs> | null;
    // Migratie van de oude themaknop (ns-theme).
    const legacy = localStorage.getItem("ns-theme");
    const p = { ...DEFAULTS, ...(legacy === "dark" ? { theme: "dark" as const } : {}), ...raw };
    if (!["light", "dark", "system"].includes(p.theme)) p.theme = "light";
    if (!["normal", "compact"].includes(p.density)) p.density = "normal";
    if (!["nl", "en"].includes(p.lang)) p.lang = "nl";
    if (!(p.start in START_PAGES)) p.start = "home";
    return p;
  } catch { return DEFAULTS; }
};

let current = read();
const listeners = new Set<() => void>();
const dark = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

export function applyPrefs(p: Prefs = current) {
  const el = document.documentElement;
  el.dataset.theme = p.theme === "system" ? (dark?.matches ? "dark" : "light") : p.theme;
  el.dataset.density = p.density;
  el.lang = p.lang;
}
dark?.addEventListener?.("change", () => applyPrefs());

export function setPrefs(patch: Partial<Prefs>) {
  current = { ...current, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* privémodus */ }
  applyPrefs();
  listeners.forEach(l => l());
}
export const getPrefs = () => current;
export function usePrefs(): Prefs {
  return useSyncExternalStore(cb => { listeners.add(cb); return () => listeners.delete(cb); }, () => current);
}
/** Eerste keer openen zonder pad: ga naar de gekozen startpagina. */
export function applyStartPage() {
  if (typeof window !== "undefined" && !window.location.hash && current.start !== "home") window.location.hash = "/" + current.start;
}
