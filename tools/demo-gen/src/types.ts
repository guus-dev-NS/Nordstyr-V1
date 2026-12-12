// Pakketformaat (format 1). Sleutels i.p.v. ids: de loader maakt er uuid v5 van. Tijden zijn relatief ("-45d").
export const FORMAT = 1;

export type Level = "afdeling" | "proces" | "taak" | "stap"; // methodiekneutraal; de loader koppelt aan de laagnamen van de module
export const LEVEL_CHILD: Record<Level, Level | null> = { afdeling: "proces", proces: "taak", taak: "stap", stap: null };

export type User = { key: string; name: string; email: string; department: string; role: "manager" | "employee"; persona?: string };
export type Agent = { key: string; name: string; purpose: string };
export type Node = {
  key: string; parent: string | null; level: Level; title: string; text: string;
  department: string;
  owner?: string;            // user-key, alleen waar het niet geërfd wordt
  performer?: string;        // user- of agent-key
  visibility?: "tenant" | "restricted";
  flow_kind?: "task" | "decision"; lane?: "main" | "side";
  review_due?: string; published_at?: string; // relatief
};
export type Branch = { node: string; label: string; kind: "next" | "node" | "end"; target?: string; end_label?: string };
export type Link = { from: string; to: string; kind: string; note?: string };

// Systeemlandschap (architectuurplaat). Alle sleutels en lijsten (laag, status, hosting, frequentie, techniek) komen uit de spec.
export type System = {
  key: string; name: string; catalog?: string;   // catalog = naam in apps/web/src/connections/catalog.ts
  owner: string; vendor: string; layer: string; status: string; hosting: string; self?: boolean; department?: string;
};
export type DataObject = { key: string; name: string; owner: string; master_system: string };
export type Interface = {
  key: string; from: string; to: string; direction: "one_way" | "two_way"; objects: string[]; frequency: string; technique: string;
  kind: string; // verbandsoort, standaard "exchanges_with"
};
export type Landscape = {
  layers: string[]; statuses: string[]; hostings: string[]; frequencies: string[]; techniques: string[];
  systems: System[]; data_objects: DataObject[]; interfaces: Interface[];
  system_use: { task: string; system: string }[];                                  // taak gebruikt systeem
  data_use: { process: string; object: string; access: "creates" | "changes" | "reads" }[]; // proces maakt/wijzigt/leest dataobject
};

export type Targets = { green: number; orange: number; red: number; tolerance: number; min_processes: number };

export type Pack = {
  pack: string; version: number; format: number; seed: string;
  company: { name: string; employees: number; sites: number; fictional: true };
  link_kinds: string[];
  targets: Targets;
  org: { departments: { key: string; name: string }[]; users: User[]; agents: Agent[] };
  library: { nodes: Node[] };
  flow: {
    branches: Branch[];
    parallel: { node: string; with: string }[];
    dependencies: { node: string; after: string }[];
  };
  reference: { cabinets: { key: string; name: string; confidential: boolean }[]; items: { key: string; cabinet: string; name: string; owner: string }[] };
  links: Link[];
  landscape?: Landscape;
  activity: Record<string, unknown>; // voorstellen, leveringslog, audit: komt met de inhoud van set 1
  demo_hooks: Record<string, unknown>;
};
