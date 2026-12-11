// Eval met het echte taalmodel (niet in CI): splitst het inkoopdocument en controleert de boom.
// Gebruik: MISTRAL_API_KEY=... npx tsx eval/import-tree.eval.ts [document.md] [model]
// Standaarddocument: test/fixtures/inkoopproces-testdocument.md. Sleutels nooit in de repo of in logs.
import { readFileSync } from "node:fs";
import { resolveModel } from "../src/capture/model.js";
import { toImportTree, treeStats, type TreeNode } from "../src/capture/tree.js";

const file = process.argv[2] ?? new URL("../test/fixtures/inkoopproces-testdocument.md", import.meta.url).pathname;
const model = resolveModel(process.argv[3] ? { provider: "mistral", model: process.argv[3] } : null);
if (!model) { console.error("Geen model: zet MISTRAL_API_KEY (of EXTRACTION_PROVIDER)."); process.exit(2); }

const t0 = Date.now();
const tree = toImportTree(await model.extractProcess(readFileSync(file, "utf8"), file.split("/").pop()!), "create");
const print = (ns: TreeNode[], d = 0): void => ns.forEach((n) => {
  const extra = [n.kind === "decision" ? "BESLISPUNT" : "", n.lane === "side" ? "zijtak" : "", n.parallel ? "tegelijk" : "",
    n.depends_on?.length ? `pas na ${n.depends_on.join(",")}` : ""].filter(Boolean).join(", ");
  console.log(`${"  ".repeat(d)}- [${n.key}] ${n.title}${extra ? ` (${extra})` : ""}`);
  n.branches?.forEach((b) => console.log(`${"  ".repeat(d + 2)}${b.label} -> ${b.kind === "node" ? b.target : b.kind}${b.end_label ? ` (${b.end_label})` : ""}`));
  print(n.children ?? [], d + 1);
});
print(tree.nodes);
const s = treeStats(tree);
console.log(`\n${model.name}, ${((Date.now() - t0) / 1000).toFixed(1)} s:`, s, `open vragen: ${tree.open_questions.length}`);

// Verwachtingen voor het inkoopdocument (8 stappen, bedragsgrenzen, nieuwe leverancier).
if (file.includes("inkoop")) {
  const all = JSON.stringify(tree);
  const checks: [string, boolean][] = [
    ["één proces bovenaan", tree.nodes.length === 1],
    ["minstens 8 taken", s.tasks >= 8],
    ["minstens 2 beslispunten", s.decisions >= 2],
    ["grens € 5.000 als beslispunt of tak", /5\.000/.test(JSON.stringify(tree.nodes[0].children?.filter((n) => n.kind === "decision")))],
    ["volgorde: behoefte vóór factuur", all.indexOf("ehoefte") < all.indexOf("actuur")],
    ["functiescheiding opgenomen", /functiescheiding/i.test(all)],
    ["SaaS/IT opgenomen", /saas/i.test(all)],
  ];
  checks.forEach(([n, ok]) => console.log(`${ok ? "ok  " : "FOUT"} ${n}`));
  process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
}
