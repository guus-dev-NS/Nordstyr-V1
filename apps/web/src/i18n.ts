// Minimale vertaling: Nederlands is de bron, Engels vult aan. Onbekende sleutel = de Nederlandse tekst zelf.
import { usePrefs, getPrefs } from "./prefs";

const EN: Record<string, string> = {
  "Start": "Home", "Instellingen": "Settings", "Platform": "Platform",
  "Overzicht": "Overview", "Kennis vastleggen": "Capture knowledge", "Proces tekenen": "Draw process",
  "Kennisbank": "Knowledge base", "Voorstellen": "Proposals", "AI koppelen": "Connect AI", "Leveringslog": "Delivery log",
  "Mensen & rechten": "People & rights", "Richtlijnen & bronnen": "Guidelines & sources", "AI-model": "AI model",
  "AI-agents": "AI agents", "Audit trail": "Audit trail", "Systeem": "System",
  "Uitloggen": "Sign out", "Account": "Account", "Menu openen": "Open menu", "Menu sluiten": "Close menu",
  "Hoofdnavigatie": "Main navigation", "Waar je bent": "Where you are",
  "Zoeken": "Search", "Opslaan": "Save", "Annuleren": "Cancel", "Verwijderen": "Delete", "Bewerken": "Edit",
  "Laden…": "Loading…", "Niets gevonden.": "Nothing found.",
  "Weergave": "Appearance", "Taal": "Language", "Thema": "Theme", "Licht": "Light", "Donker": "Dark", "Systeeminstelling": "Match system",
  "Persoonlijke voorkeuren voor de interface. Ze gelden alleen voor jou, in deze browser.": "Personal interface preferences. They apply only to you, in this browser.",
  "Dichtheid": "Density", "Normaal": "Normal", "Compact": "Compact", "Startpagina": "Start page",
};
export const tr = (s: string, lang = getPrefs().lang) => (lang === "en" ? EN[s] ?? s : s);
/** Hook: vertaalfunctie die meeverandert met de taalkeuze. */
export function useT() { const { lang } = usePrefs(); return (s: string) => tr(s, lang); }
