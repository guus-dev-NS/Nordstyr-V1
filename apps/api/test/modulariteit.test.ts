// Bewakingstest modulariteit: kern en web mogen niet nieuw vastgroeien aan de governance-module (gov_library).
// Bestaande lekken staan in de allowlists hieronder. Die mogen alleen KRIMPEN: een latere fix haalt een regel weg
// of verlaagt een teller. Een nieuw lek laat deze test falen; verhoog nooit een teller om groen te worden.
// Toegestane interface van de kern naar de module: modules/registry.ts en modules/types.ts (GovernanceModule).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../../..");
const apiSrc = join(root, "apps/api/src");
const webSrc = join(root, "apps/web/src");

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(tsx?|css)$/.test(n) ? [p] : [];
  });
const rel = (p: string) => relative(root, p).replaceAll("\\", "/");
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

// Toegestaan buiten modules/: alleen de interface.
const ALLOWED_MODULE_IMPORTS = new Set(["registry", "types"]);
// Bestaande lekken API: bestand -> module-bestanden die het direct importeert.
const API_IMPORT_ALLOWLIST: Record<string, string[]> = {
  "apps/api/src/app.ts": ["gov_library.routes"], // route /v1/library direct gemonteerd
};
// Bestaande lekken API: bestanden buiten modules/ die "gov_library" noemen (naam of SQL-schema).
const API_NAME_ALLOWLIST: Record<string, number> = {
  "apps/api/src/app.ts": 2, // import + route-mount
};
// Bestaande lekken web: aantal directe "/v1/library"-aanroepen per bestand.
const WEB_LIBRARY_CALLS: Record<string, number> = {
  "apps/web/src/pages/Library.tsx": 16,
  "apps/web/src/pages/Proposals.tsx": 5,
  "apps/web/src/pages/Capture.tsx": 3,
  "apps/web/src/pages/Structure.tsx": 3,
};

describe("modulariteit: kern -> governance-module", () => {
  const core = walk(apiSrc).filter((f) => !rel(f).startsWith("apps/api/src/modules/"));

  it("kern importeert alleen de module-interface (registry/types), behalve allowlist", () => {
    const found: Record<string, string[]> = {};
    for (const f of core) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/from\s+["'](?:\.\.?\/)+modules\/([\w.]+?)(?:\.js)?["']/g)) {
        if (!ALLOWED_MODULE_IMPORTS.has(m[1])) (found[rel(f)] ??= []).push(m[1]);
      }
    }
    for (const [file, mods] of Object.entries(found)) {
      const allowed = API_IMPORT_ALLOWLIST[file] ?? [];
      const extra = mods.filter((m) => !allowed.includes(m));
      expect(extra, `${file} importeert modules/${extra.join(", ")} direct. Ga via registry.ts/types.ts`).toEqual([]);
    }
  });

  it("kern noemt gov_library niet (naam of SQL-schema), behalve allowlist", () => {
    for (const f of core) {
      const n = count(readFileSync(f, "utf8"), /gov_library/g);
      const max = API_NAME_ALLOWLIST[rel(f)] ?? 0;
      expect(n, `${rel(f)} verwijst ${n}x naar gov_library (toegestaan: ${max})`).toBeLessThanOrEqual(max);
    }
  });

  it("allowlist API bevat geen verouderde regels", () => {
    for (const f of Object.keys(API_IMPORT_ALLOWLIST)) {
      const src = readFileSync(join(root, f), "utf8");
      for (const m of API_IMPORT_ALLOWLIST[f]) expect(src, `${f} importeert ${m} niet meer: haal uit allowlist`).toContain(`modules/${m}`);
    }
  });
});

describe("modulariteit: web -> governance-module", () => {
  const files = walk(webSrc);

  it("web noemt gov_library niet", () => {
    for (const f of files) expect(readFileSync(f, "utf8"), rel(f)).not.toContain("gov_library");
  });

  it("web roept /v1/library alleen aan vanuit bestaande bestanden, niet vaker dan nu", () => {
    for (const f of files) {
      const n = count(readFileSync(f, "utf8"), /\/v1\/library/g);
      const max = WEB_LIBRARY_CALLS[rel(f)] ?? 0;
      expect(n, `${rel(f)} roept /v1/library ${n}x aan (toegestaan: ${max})`).toBeLessThanOrEqual(max);
    }
  });

  it("allowlist web bevat geen verouderde tellers", () => {
    for (const [f, max] of Object.entries(WEB_LIBRARY_CALLS)) {
      const n = count(readFileSync(join(root, f), "utf8"), /\/v1\/library/g);
      expect(n, `${f}: teller te hoog, verlaag naar ${n}`).toBe(max);
    }
  });
});
