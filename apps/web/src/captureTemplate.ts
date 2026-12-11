// Vastlegsjabloon: een prompt + invulformat voor een externe AI die de gebruiker interviewt.
// Laagnamen komen uit de methodiek van de tenant (niet hard-coded); het resultaat is importeerbaar als voorstel.
import { childOf, levelName, plural, topLevel, type Methodology } from "./methodology";

export function captureTemplate(m: Methodology | null | undefined): string {
  const top = topLevel(m);
  const proc = top === undefined ? undefined : childOf(m, top);
  const task = proc === undefined ? undefined : childOf(m, proc);
  const step = task === undefined ? undefined : childOf(m, task);
  const n = (p?: number, d = "onderdeel") => (p === undefined ? d : levelName(m, p).toLowerCase());
  const P = n(proc, "proces"), T = n(task, "taak"), S = n(step, "stap");
  const Tm = plural(T), Sm = plural(S);
  const H = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return `# Opdracht voor de AI

Je helpt mij een ${P} in kaart te brengen voor NordStyr, een kennisbank die goedgekeurde bedrijfskennis aan AI levert.
Interview mij en vul daarmee het sjabloon hieronder. Werk zo:

1. Vraag eerst naam, doel en eigenaar (afdeling).
2. Loop alles door van begin tot eind. Stel steeds één of twee korte vragen. Vraag door op: wie doet het (uitvoerder: mens of AI-agent), wat precies, welke regels, bedragen en termijnen, en wat er misgaat.
3. Zoek actief naar beslispunten (waar het proces vertakt), taken die tegelijk lopen, en uitzonderingen.
4. Verzin niets. Wat ik niet weet, zet je onder "Open vragen".
5. Als ik zeg dat het klaar is, geef je het volledig ingevulde sjabloon als één Markdown-blok. Daarna importeer ik het in NordStyr via Capture > Kennis vastleggen. Het wordt daar een voorstel dat de eigenaar beoordeelt.

# Sjabloon

# [Naam van het ${P}]

Eigenaar: [afdeling]. Versie [x], laatst herzien [maand jaar].

## Doel
[Waarom bestaat dit, in 1-2 zinnen.]

## Rollen
- **[Rol]:** [verantwoordelijkheid]

## Regels die overal gelden
- [Regel die overal geldt]

## ${H(Tm)}

### 1. [Titel ${T}]
Eigenaar: [mens die verantwoordelijk is]
Uitvoerder: [rol, of AI-agent]
[Wat er gebeurt, 1-3 zinnen.]
Regels:
- [Regel of voorwaarde hierbij]

### 2. [Vraag?] (Beslispunt)
[Waarop wordt beslist.]
- [Uitkomst A] → naar: [titel ${T}]
- [Uitkomst B] → ga door
- [Uitkomst C] → einde: [hoe het eindigt]

### 3. [Titel ${T}]
Zijtak: ja
Uitvoerder: [rol]
[Alleen bereikt via een uitkomst; staat direct onder het beslispunt.]

### 4. [Titel ${T}]
Uitvoerder: [rol]
[Wat er gebeurt.]
${H(Sm)}:
1. [${H(S)}]: [korte uitleg]

### 5. [Titel ${T}]
Tegelijk met vorige: ja
Uitvoerder: [rol]
[Alleen als twee ${Tm} echt tegelijk lopen.]

## Uitzonderingen
- [Uitzondering die niet bij één onderdeel hoort]

## Open vragen
- [Wat nog onduidelijk is]

# Schrijfregels
- Elk onderdeel van niveau "${T}" is één genummerde kop "### n. Titel". De volgorde is de volgorde in het schema.
- Een beslispunt is een eigen "${T}" met een vraag als titel, "(Beslispunt)" erachter en één regel per uitkomst met →.
- ${H(Sm)} alleen als een "${T}" echt uit losse handelingen bestaat. Laat weg wat niet van toepassing is.
- Schrijf letterlijk: bedragen, termijnen, rollen.
`;
}
