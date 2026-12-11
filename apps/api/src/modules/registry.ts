// Moduleregistry: welke adapter hoort bij een modulecode. Welke modules een tenant heeft,
// bepaalt alleen team NordStyr (app.tenant_modules); de API leest dat via app.active_modules().
import type { Tx } from "../db.js";
import { govLibrary } from "./gov_library.js";
import { refData } from "./ref_data.js";
import type { GovernanceModule, ReferenceModule } from "./types.js";

const governance: Record<string, GovernanceModule> = { [govLibrary.code]: govLibrary };

export async function activeModules(tx: Tx): Promise<Set<string>> {
  return new Set((await tx`select code from app.active_modules()`).map((r) => r.code as string));
}

/** De governance-module van de huidige tenant, of null als er geen aan staat. */
export async function governanceFor(tx: Tx): Promise<GovernanceModule | null> {
  for (const code of await activeModules(tx)) if (governance[code]) return governance[code];
  return null;
}

/** Richtlijnen & bronnen van de huidige tenant, of null als de module uit staat. */
export async function referenceFor(tx: Tx): Promise<ReferenceModule | null> {
  return (await activeModules(tx)).has(refData.code) ? refData : null;
}
