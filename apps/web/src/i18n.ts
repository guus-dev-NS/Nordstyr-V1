// Vertaling NL/EN. Nederlands is de bron: de Nederlandse tekst is de sleutel, Engels staat in i18n/en/*.ts.
// Onbekende sleutel = de Nederlandse tekst zelf. Variabelen: "{n} wachten" + t(s, { n: 3 }).
// Taal kiezen: Instellingen > Systeem (prefs.lang). Test (test/i18n.test.ts) bewaakt dat elke gebruikte tekst een Engelse vertaling heeft.
import { usePrefs, getPrefs, type Prefs } from "./prefs";
import { EN } from "./i18n/en";

export type Vars = Record<string, string | number>;
const fill = (s: string, v?: Vars) => (v ? s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : s);
export const translate = (s: string, lang: Prefs["lang"], v?: Vars) => fill(lang === "en" ? EN[s] ?? s : s, v);

/** Vertaalfunctie buiten React om (gebruikt de huidige taalkeuze). */
export const tr = (s: string, v?: Vars) => translate(s, getPrefs().lang, v);
/** Markeert een tekst voor vertaling zonder hem nu te vertalen (voor tabellen/constanten; vertaal later met t()). */
export const N = (s: string) => s;
/** Hook: vertaalfunctie die meeverandert met de taalkeuze. */
export function useT() { const { lang } = usePrefs(); return (s: string, v?: Vars) => translate(s, lang, v); }

/** Taalcode voor datum en getal. */
export const locale = (lang: Prefs["lang"] = getPrefs().lang) => (lang === "en" ? "en-GB" : "nl-NL");
export const fmtDateTime = (d: string | Date) =>
  new Date(d).toLocaleString(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const fmtDate = (d: string | Date) => new Date(d).toLocaleDateString(locale(), { day: "numeric", month: "short" });
export const fmtDateNum = (d: string | Date) => new Date(d).toLocaleDateString(locale());
export const fmtDateLong = (d: string | Date) => new Date(d).toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" });
