// Methodiek van de tenant (GET /v1/methodology): de web kent de ladder niet zelf, maar leest lagen, namen en vlaggen hieruit.
import { tr } from "./i18n";
import { getPrefs, usePrefs } from "./prefs";
import { useApi } from "./useApi";

export type MethodLevel = { position: number; name: string; children: number[]; has_flow: boolean; org_wide: boolean };
export type Methodology = { module: string; levels: MethodLevel[] };

// Standaardnamen uit oudere tenants kunnen Engels zijn: toon altijd de Nederlandse laagnaam.
const NL: Record<string, string> = { task: "Taak", process: "Proces", step: "Stap", department: "Afdeling" };
export const nlLevel = (n: string) => NL[n.trim().toLowerCase()] ?? n;
/** Laagnaam in de gekozen taal: standaardnamen worden vertaald, eigen namen blijven staan. */
export const levelLabel = (n: string) => tr(nlLevel(n));

export const useMethodology = () => {
  usePrefs();   // opnieuw tekenen bij taalwissel
  const r = useApi<Methodology>("/v1/methodology");
  return r.data?.levels ? { ...r, data: { ...r.data, levels: r.data.levels.map((l) => ({ ...l, name: levelLabel(l.name) })) } } : r;
};

const at = (m: Methodology | null | undefined, pos: number) => m?.levels?.find((l) => l.position === pos);
/** Laag voor stukken van de hele organisatie (strategie, missie, visie). */
export const isOrgWide = (m: Methodology | null | undefined, pos: number) => !!at(m, pos)?.org_wide;
/** Eerste laag die geen organisatiebrede laag is (de afdelingslaag): daar begint het werk per afdeling. */
export const topLevel = (m: Methodology | null | undefined) => m?.levels?.find((l) => !l.org_wide)?.position;
/** Volgende laag onder deze (de API kiest die zelf); undefined = niets daaronder. */
export const childOf = (m: Methodology | null | undefined, pos: number) => at(m, pos)?.children?.[0];
/** Laag boven deze. */
export const parentOf = (m: Methodology | null | undefined, pos: number) => m?.levels?.find((l) => l.children.includes(pos))?.position;
/** De kinderen van deze laag hebben een volgorde/schema (flow): dan toont de pagina de volgorde-editor. */
export const flowChild = (m: Methodology | null | undefined, pos: number) => {
  const c = childOf(m, pos);
  return c !== undefined && at(m, c)?.has_flow ? at(m, c) : undefined;
};
export const levelName = (m: Methodology | null | undefined, pos: number) => at(m, pos)?.name ?? "";

/** Eenvoudig meervoud (NL of EN) voor een laagnaam (taak > taken, stap > stappen, proces > processen). */
export function plural(name: string): string {
  const w = name.toLowerCase();
  if (getPrefs().lang === "en") return /(s|x|ch|sh)$/.test(w) ? `${w}es` : `${w}s`;
  const m = /^(.*?)([aeiou])\2([^aeiou])$/.exec(w);      // lange klinker + medeklinker: taak > taken
  if (m) return `${m[1]}${m[2]}${m[3]}en`;
  if (/[^aeiou][aeiou][^aeiou]$/.test(w)) return `${w}${w.slice(-1)}en`;   // korte klinker: stap > stappen
  if (/s$/.test(w)) return `${w}sen`;                    // proces > processen
  return `${w}en`;
}
