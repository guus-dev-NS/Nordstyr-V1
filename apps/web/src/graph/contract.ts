// Neutraal graafcontract: het enige wat een voorkant (renderer) van de kennisgraaf mag kennen.
// Een andere weergave = een andere renderer die GraphViewProps implementeert; niets hier hangt van de bol af.
// Aansluiting API: knopen/verbanden volgen app.links (PR 157); "part_of" is de bibliotheekladder (afgeleid, geen link).

/** Soort knoop. "hidden" = anonieme knoop zonder toegang: nooit titel, nooit oplichten. Onbekende soorten tekent een renderer neutraal. */
export type NodeKind = "policy" | "department" | "process" | "task" | "step" | "guideline" | "hidden" | (string & {});
/** Soort verband. part_of: from = kind, to = ouder (ladder). Overige keys = link-kinds uit app.links; onbekende soorten blijven geldig. */
export type EdgeKind = "part_of" | "refers_to" | "depends_on" | "delivers_to" | "governed_by" | "conflicts_with" | (string & {});

export type GraphNode = {
  id: string;
  kind: NodeKind;
  /** Afdeling (id of code) voor kleuren per afdeling; null = organisatiebreed of anoniem. */
  department: string | null;
  /** null = anoniem (geen toegang). */
  title: string | null;
};
export type GraphEdge = { from: string; to: string; kind: EdgeKind };
export type GraphData = { nodes: GraphNode[]; edges: GraphEdge[] };

/** Antwoord op een vraag: de gebruikte knopen in leesvolgorde (pad), waarvan sommige als bron. Alleen zichtbare knopen. */
export type GraphAnswer = {
  question: string;
  title: string;
  steps: string[];
  /** Knoop-id's in volgorde van het pad; alleen deze lichten op. */
  used: string[];
  /** Subset van used die als bron op de kaart staat. */
  sources: string[];
  /** Aantal bronnen buiten de rechten van de gebruiker (alleen een getal). */
  hiddenCount: number;
};

/** Wat een bron van graafdata levert; nu mockdata, later de API (/v1/graph + get_context). */
export type GraphSource = {
  load(): Promise<GraphData>;
  ask(question: string): Promise<GraphAnswer | null>;
  /** Voorbeeldvragen voor onder de vraagbalk. */
  suggestions(): string[];
};

/** Eigenschappen van elke renderer. Geen teksten: de pagina doet tooltip en antwoordkaart. */
export type GraphViewProps = {
  data: GraphData;
  /** Op te lichten knopen in volgorde; null = rust. */
  highlight: string[] | null;
  /** Laat één knoop kort oplichten (n verhoogt bij elke klik). */
  pulse?: { id: string; n: number } | null;
  /** Muis boven knoop (schermcoördinaten relatief aan de renderer) of null. */
  onHover?: (hit: { id: string; x: number; y: number } | null) => void;
  /** Wordt eenmalig aangeroepen als de lay-out klaar is. */
  onReady?: () => void;
};
