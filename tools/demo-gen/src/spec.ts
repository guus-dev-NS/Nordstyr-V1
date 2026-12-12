import type { Landscape, Targets } from "./types.ts";

// Compacte invoer per set (TypeScript i.p.v. YAML: geen dependency, wel typecontrole).
export type TaskT = { t: string; decision?: boolean; side?: boolean; parallel?: boolean; after?: number[]; uses?: boolean };
export type ProcessType = { id: string; label: string; tasks: TaskT[] };
export type DeptSpec = {
  key: string; name: string; people: number;
  processes: [name: string, typeId: string][]; // met de hand benoemd
  fill: number;                                  // aantal extra processen uit type x onderwerp
  subjects: string[];
  systems?: string[];                            // systemen die taken in deze afdeling gebruiken
  objects?: [objectKey: string, access: "creates" | "changes" | "reads"][];
  confidential?: boolean; weak?: boolean;        // zwakke afdeling: meer oranje/rood
};
export type LinkRule = {
  kind: string; count: number;
  from: { dept: string }; to: { dept: string } | { cabinet: string };
};
export type SystemRow = [key: string, name: string, catalog: string | "", vendor: string, layer: string, status: string, hosting: string, owner: string];
export type ObjectRow = [key: string, name: string, owner: string, masterSystem: string];
export type InterfaceRow = [from: string, to: string, dir: "one_way" | "two_way", objects: string[], frequency: string, technique: string];

export type Spec = {
  pack: string; version: number; seed: string;
  company: { name: string; employees: number; sites: number };
  linkKinds: string[]; // configureerbaar; moet aansluiten op app.links (PR 157)
  targets: Targets;
  firstNames: string[]; lastNames: string[];
  personas: { key: string; name: string; dept: string; role: "manager" | "employee"; persona: string }[];
  agents: { key: string; name: string; purpose: string }[];
  departments: DeptSpec[];
  processTypes: ProcessType[];
  stepPhrases: string[]; // gebruikt {t} voor de taaknaam
  reference: { cabinets: { key: string; name: string; confidential?: boolean }[]; items: { key: string; cabinet: string; name: string; ownerDept: string }[] };
  linkRules: LinkRule[];
  gap?: { dept: string; name: string };
  hooks?: Record<string, unknown>;
  landscape?: {
    layers: string[]; statuses: string[]; hostings: string[]; frequencies: string[]; techniques: string[];
    interfaceKind: string; // bijv. "exchanges_with"
    systems: SystemRow[]; objects: ObjectRow[]; interfaces: InterfaceRow[];
    usePerDept: number;  // kans (0-1) dat een taak met uses=true een systeem koppelt
  };
};
export type { Landscape };
