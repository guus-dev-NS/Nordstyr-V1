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
export type Link = { from: string; to: string; kind: string; attributes?: Record<string, unknown> };

// Systeemlandschap (architectuurplaat), afgestemd op docs/schema.md (ref_data kind system/data_object, kastcategorie architecture).
// Waarden van laag, status, frequentie en techniek zijn vast (de database weigert andere); de verbandsoorten staan in link_kinds.
export const LAYERS = ["front_office", "back_office", "data", "ai"];
export const SYSTEM_STATUSES = ["in_use", "phasing_out"];
export const FREQUENCIES = ["realtime", "hourly", "daily", "weekly", "monthly", "on_demand"];
export const TECHNIQUES = ["api", "file", "middleware", "other"];
export const KIND_EXCHANGE = "exchanges_data_with", KIND_USES = "uses_system", KIND_MAINTAINS = "maintains_data";
export type System = {
  key: string; name: string; catalog_name: string; // naam uit apps/web/src/connections/catalog.ts, of leeg
  vendor: string; layer: string; role: string; hosting: string; eu: boolean; status: string;
  owner: string; is_nordstyr?: boolean;
};
export type DataObject = { key: string; name: string; description: string; source_system: string; owner: string };
export type Landscape = { cabinet: { key: string; name: string; category: "architecture" }; systems: System[]; data_objects: DataObject[] };
// De koppelingen zelf staan in Pack.links: exchanges_data_with (systeem-systeem), uses_system (taak-systeem), maintains_data (proces-dataobject).

// Activiteit (voorstellen, leveringen, AI-regels): verwijst met sleutels naar knopen, gebruikers en richtlijnen. De loader maakt er rijen van.
export type ProposalSeed = {
  key: string; origin: "colleague" | "ai"; kind: "edit" | "order";
  target: string;             // knoop-sleutel (taak of proces)
  proposer: string;           // user-sleutel, of "ai" (kenmerk "AI (Govern)")
  title: string; summary: string;
  change: { text?: string; title?: string; move?: string; after?: string };
  conflicts_with?: string;    // sleutel van een ander voorstel op hetzelfde doel
  created: string;            // relatief
  visible_to?: string;        // user-sleutel die het voorstel moet beoordelen
};
export type DeliverySeed = { client: string; user: string; question: string; items: string[]; at: string };
export type AiRuleSeed = { item: string; effect: "block"; client: string | null; note: string };
export type Activity = { proposals: ProposalSeed[]; deliveries: DeliverySeed[]; ai_rules: AiRuleSeed[] };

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
  reference: { cabinets: { key: string; name: string; confidential: boolean; category?: string }[]; items: { key: string; cabinet: string; name: string; owner: string; text?: string }[] };
  links: Link[];
  landscape?: Landscape;
  activity: Partial<Activity>; // leeg bij kleine sets
  demo_hooks: Record<string, unknown>;
};
