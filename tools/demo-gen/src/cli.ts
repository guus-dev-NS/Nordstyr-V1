// Gebruik: node tools/demo-gen/src/cli.ts generate <set> [uit.json]   |   validate <pakket.json>
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { generate } from "./generate.ts";
import { parseCatalog, validate } from "./validate.ts";
import type { Pack } from "./types.ts";

const root = resolve(import.meta.dirname, "../../..");
const catalog = () => parseCatalog(readFileSync(resolve(root, "apps/web/src/connections/catalog.ts"), "utf8"));
const [cmd, arg, out] = process.argv.slice(2);

function report(pack: Pack) {
  const r = validate(pack, { catalog: catalog() });
  console.log(JSON.stringify(r.stats));
  r.warnings.forEach((w) => console.warn("waarschuwing:", w));
  r.errors.forEach((e) => console.error("fout:", e));
  if (r.errors.length) process.exit(1);
}

if (cmd === "generate" && arg) {
  const spec = (await import(`../sets/${arg}/spec.ts`)).default;
  const pack = generate(spec);
  const file = out ?? resolve(root, `tools/demo-gen/out/${pack.pack}-v${pack.version}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(pack));
  console.log("geschreven:", file);
  report(pack);
} else if (cmd === "validate" && arg) {
  report(JSON.parse(readFileSync(arg, "utf8")));
} else { console.error("gebruik: generate <set> [uit.json] | validate <pakket.json>"); process.exit(2); }
