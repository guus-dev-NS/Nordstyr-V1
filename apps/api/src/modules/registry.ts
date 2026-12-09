// Moduleregistry: welke adapter hoort bij een modulecode. Welke modules een tenant heeft,
// bepaalt alleen team NordStyr (app.tenant_modules); de API leest dat via app.active_modules().
import type { Tx } from "../db.js";
import { govLibrary } from "./gov_library.js";
import type { GovernanceModule } from "./types.js";

const governance: Record<string, GovernanceModule> = { [govLibrary.code]: govLibrary };

export async function activeModules(tx: Tx): Promise<Set<string>> {
  return new Set((await tx`select code from app.active_modules()`).map((r) => r.code as string));
}

/** De governance-module van de huidige tenant, of null als er geen aan staat. */
export async function governanceFor(tx: Tx): Promise<GovernanceModule | null> {
  for (const code of await activeModules(tx)) if (governance[code]) return governance[code];
  return null;
}
