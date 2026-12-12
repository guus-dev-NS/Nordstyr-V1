import type { KeyProcess, KeyTask, TaskT } from "../../src/spec.ts";

// Korte schrijfwijze. Vlaggen vooraan de naam: ? beslispunt, ~ zijtak, | parallel met vorige taak; @ aan het eind: gebruikt een systeem.
const flags = (n: string) => {
  const m = /^([?~|]*)(.*?)(@?)$/.exec(n)!;
  return { decision: m[1].includes("?"), side: m[1].includes("~"), parallel: m[1].includes("|"), uses: m[3] === "@", t: m[2] };
};
/** Sjabloontaken: "?Alles in orde?;~Afwijking melden" */
export const types = (src: string): TaskT[] => src.split(";").map((x) => { const f = flags(x.trim()); return { t: f.t, ...(f.decision ? { decision: true } : {}), ...(f.side ? { side: true } : {}), ...(f.parallel ? { parallel: true } : {}), ...(f.uses ? { uses: true } : {}) }; });
/** Sleutelproces: taken als [naam, "stap | stap | stap"]. */
export const key = (dept: string, name: string, text: string, tasks: [string, string][], owner?: string): KeyProcess => ({
  dept, name, text, ...(owner ? { owner } : {}),
  tasks: tasks.map(([n, steps]): KeyTask => { const f = flags(n); return { t: f.t, steps, ...(f.decision ? { decision: true } : {}), ...(f.side ? { side: true } : {}), ...(f.parallel ? { parallel: true } : {}), ...(f.uses ? { uses: true } : {}) }; }),
});
