import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { generate } from "../src/generate.ts";
import { parseCatalog, validate } from "../src/validate.ts";
import { uuid5, relDays } from "../src/util.ts";
import spec from "../sets/voorbeeld/spec.ts";
import type { Pack } from "../src/types.ts";
import type { Spec } from "../src/spec.ts";

const catalog = parseCatalog(readFileSync(resolve(import.meta.dirname, "../../../apps/web/src/connections/catalog.ts"), "utf8"));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const ok = (p: Pack) => validate(p, { catalog });
const bad = (p: Pack, re: RegExp) => assert.ok(ok(p).errors.some((e) => re.test(e)), `verwachtte fout ${re}, kreeg ${ok(p).errors.join(" | ")}`);

/** Opgeschaalde variant: zelfde generator met veel onderwerpen, zoals set 1 (~500 processen). */
function scaled(): Spec {
  const s = clone(spec);
  s.departments.forEach((d) => { d.subjects = Array.from({ length: 30 }, (_, i) => `onderwerp ${i + 1}`); d.fill = 85; d.weak = false; });
  s.gap = undefined; s.hooks = {};
  return s;
}

test("catalogus wordt gelezen", () => { assert.ok(catalog.length > 40); assert.ok(catalog.some((c) => c.name === "Claude" && c.dir === "deliver")); });
test("uuid v5 is stabiel en bekend", () => {
  assert.equal(uuid5("www.example.com", "6ba7b810-9dad-11d1-80b4-00c04fd430c8"), "2ed6657d-e927-568b-95e1-2665a8aea6a2");
  assert.notEqual(uuid5("a", "6ba7b810-9dad-11d1-80b4-00c04fd430c8"), uuid5("b", "6ba7b810-9dad-11d1-80b4-00c04fd430c8"));
});
test("relatieve tijd", () => { assert.equal(relDays("-45d"), -45); assert.equal(relDays("+5d"), 5); assert.ok(Number.isNaN(relDays("morgen"))); });

test("generator is deterministisch en seed telt", () => {
  assert.equal(JSON.stringify(generate(spec)), JSON.stringify(generate(spec)));
  assert.notEqual(JSON.stringify(generate(spec)), JSON.stringify(generate({ ...spec, seed: "anders" })));
});
test("voorbeeldset is geldig", () => {
  const r = ok(generate(spec));
  assert.deepEqual(r.errors, []);
  assert.ok(r.stats.systemen >= 20 && r.stats.systemen <= 30);
  assert.ok(r.stats.verbanden > 0);
});
test("opgeschaalde set haalt de aantallen en de stoplichtverdeling", () => {
  const p = generate(scaled()), r = ok(p);
  assert.deepEqual(r.errors, []);
  assert.ok(r.stats.processen >= 500, `processen ${r.stats.processen}`);
  assert.ok(r.stats.taken > 2500 && r.stats.stappen > 8000, JSON.stringify(r.stats));
});
test("gat-proces is leeg en rood", () => {
  const p = generate(spec);
  const gap = p.library.nodes.find((n) => n.key === "svc.retourafhandeling")!;
  assert.ok(gap && !p.library.nodes.some((n) => n.parent === gap.key));
});

test("validator: ladder, eigenaar, uitvoerder", () => {
  let p = clone(generate(spec)); p.library.nodes.find((n) => n.level === "stap")!.parent = "afd.svc"; bad(p, /breekt de ladder/);
  p = clone(generate(spec)); p.library.nodes.find((n) => n.level === "proces")!.owner = "p.monteur"; bad(p, /geen own-rechten/);
  p = clone(generate(spec)); p.library.nodes.find((n) => n.level === "proces" && n.department === "inkoop")!.owner = "p.hoofdservice"; bad(p, /hoort niet bij afdeling/);
  p = clone(generate(spec)); p.library.nodes.find((n) => n.level === "taak" && n.performer)!.performer = "niemand"; bad(p, /geen mens of agent/);
});
test("validator: flow", () => {
  let p = clone(generate(spec));
  const dec = p.flow.branches.find((b) => b.kind === "node")!; dec.target = "svc.retourafhandeling"; bad(p, /broer\/zus|bestaat niet/);
  p = clone(generate(spec)); const tasks = p.library.nodes.filter((n) => n.parent === "hr.onboarding-nieuwe-medewerker");
  p.flow.dependencies.push({ node: tasks[0].key, after: tasks[2].key }); bad(p, /kring/);
  p = clone(generate(spec)); p.flow.parallel.push({ node: "afd.svc", with: "afd.hr" }); bad(p, /geen broers\/zussen/);
});
test("validator: verbanden", () => {
  let p = clone(generate(spec)); p.links.push({ from: "afd.svc", to: "afd.svc", kind: "see_also" }); bad(p, /op zichzelf/);
  p = clone(generate(spec)); p.links.push({ from: "afd.svc", to: "afd.hr", kind: "onbekend" }); bad(p, /niet in link_kinds/);
  p = clone(generate(spec)); p.links.push({ from: "afd.svc", to: "bestaat-niet", kind: "see_also" }); bad(p, /onbekend eindpunt/);
});
test("validator: geen echte namen", () => {
  let p = clone(generate(spec)); p.org.users[0].email = "iemand@gmail.com"; bad(p, /demo\.invalid/);
  p = clone(generate(spec)); p.library.nodes[1].text = "Werkt met Vaillant ketels"; bad(p, /verboden woord/);
});
const ex = (p: Pack) => p.links.filter((l) => l.kind === "exchanges_data_with");
test("validator: systeemlandschap", () => {
  let p = clone(generate(spec)); p.landscape!.systems[1].catalog_name = "Bestaat Niet"; bad(p, /connectie-catalogus/);
  p = clone(generate(spec)); p.landscape!.systems[1].layer = "kennis"; bad(p, /laag/);
  p = clone(generate(spec)); p.landscape!.systems[1].status = "live"; bad(p, /status/);
  p = clone(generate(spec)); (ex(p)[0].attributes!.data_objects as string[]) = ["spook"]; bad(p, /dataobject spook onbekend/);
  p = clone(generate(spec)); ex(p)[0].attributes!.technique = "telepathie"; bad(p, /techniek/);
  p = clone(generate(spec)); ex(p)[0].attributes!.frequency = "uurlijks"; bad(p, /frequentie/);
  p = clone(generate(spec)); ex(p)[0].attributes!.extra = 1; bad(p, /onbekende attributen/);
  p = clone(generate(spec)); p.landscape!.data_objects[0].owner = "nobody"; bad(p, /eigenaar/);
  p = clone(generate(spec)); p.links = p.links.filter((l) => !(l.kind === "exchanges_data_with" && (l.to === "claude" || l.to === "copilot"))); bad(p, /Deliver-tool/);
  p = clone(generate(spec)); p.links = p.links.filter((l) => !(l.kind === "exchanges_data_with" && (l.from === "dms" || l.from === "chat"))); bad(p, /Capture-tool/);
  p = clone(generate(spec)); p.links.push({ from: "afd.svc", to: "erp", kind: "uses_system" }); bad(p, /moet een taak zijn/);
  p = clone(generate(spec)); p.links.push({ from: "svc.retourafhandeling", to: "klant", kind: "maintains_data", attributes: { action: "reads" } }); bad(p, /create of update/);
  p = clone(generate(spec)); p.link_kinds = p.link_kinds.filter((k) => k !== "uses_system"); bad(p, /link_kinds mist/);
  p = clone(generate(spec)); p.links.push({ from: "svc.retourafhandeling", to: "klant", kind: "maintains_data", attributes: { action: "update" } }); assert.deepEqual(ok(p).errors, []);
});
test("verbandsoorten zijn configureerbaar", () => {
  const s = clone(spec); s.linkKinds = [...s.linkKinds, "refers_to"]; s.linkRules = [{ kind: "refers_to", count: 3, from: { dept: "svc" }, to: { dept: "hr" } }];
  const p = generate(s);
  assert.equal(p.links.filter((l) => l.kind === "refers_to").length, 3);
  assert.deepEqual(ok(p).errors, []);
});

test("set 1: schaal, haakjes en validator groen", async () => {
  const set1 = (await import("../sets/set1/spec.ts")).default;
  const p = generate(set1), r = ok(p);
  assert.deepEqual(r.errors, []);
  assert.ok(r.stats.processen >= 480 && r.stats.processen <= 530, `processen ${r.stats.processen}`);
  assert.ok(r.stats.taken >= 3800 && r.stats.stappen >= 13000);
  assert.equal(r.stats.voorstellen, 5);
  assert.equal(JSON.stringify(generate(set1)), JSON.stringify(p), "deterministisch");
  const gap = p.library.nodes.find((n) => n.key === "svc.retourafhandeling")!;
  assert.equal(gap.text, ""); assert.ok(!p.library.nodes.some((n) => n.parent === gap.key));
  assert.ok(p.library.nodes.filter((n) => n.level === "proces" && n.text.length > 60 && n.owner).length >= 25);
  assert.ok(p.library.nodes.filter((n) => n.department === "hr" && n.level === "proces").every((n) => n.visibility === "restricted"));
  assert.ok(p.landscape!.systems.length >= 20 && p.landscape!.systems.some((s) => s.is_nordstyr));
});
test("validator: voorstel met onbekend doel faalt", async () => {
  const set1 = (await import("../sets/set1/spec.ts")).default, p = generate(set1);
  p.activity.proposals![0].target = "bestaat.niet"; bad(p, /doel .* bestaat niet/);
});
