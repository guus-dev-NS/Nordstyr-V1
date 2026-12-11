// Import als boom: modeluitvoer -> gecontroleerde boom -> importvoorstel -> eigenaar keurt goed -> procesflow klopt.
// Eval-fixture: fixtures/inkoop-model.json = uitvoer in de vorm die het model voor het inkoopdocument hoort te geven
// (bron: /mnt/project-files/v1/test/inkoopproces-testdocument.md), inclusief fouten die NordStyr moet repareren.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setup, teardown, token } from "./fixture.js";
import { toImportTree, treeStats, validateTree, type TreeNode } from "../src/capture/tree.js";

const { app } = await import("../src/app.js");
const { sql } = await import("../src/db.js");
const modelOut = JSON.parse(readFileSync(new URL("./fixtures/inkoop-model.json", import.meta.url), "utf8"));
const doc = "# Inkoopproces\n\n## Stappen\n1. **Behoefte melden.** ...";

describe("boom uit modeluitvoer", () => {
  it("inkoopdocument onder een afdeling: proces met taken, beslispunten, zijtakken en stappen", () => {
    const t = toImportTree(validateTree(modelOut), "create");
    expect(t.nodes).toHaveLength(1);
    const p = t.nodes[0];
    expect(p.title).toBe("Inkoopproces");
    expect(p.text).toContain("## Doel");
    expect(p.text).toContain("**Financieel manager:** keurt middelgrote");
    expect(p.text).toContain("Functiescheiding");
    const tasks = p.children!;
    expect(tasks.map((x) => x.title)).toEqual(["Behoefte melden", "Budgetcheck", "Bedrag van de aankoop?", "Goedkeuring afdelingsmanager",
      "Goedkeuring financieel manager", "Goedkeuring directie", "Bedrag vanaf € 5.000?", "Offertes vergelijken", "Nieuwe leverancier?",
      "Leverancier screenen", "Bestellen", "Ontvangst", "Factuurverwerking"]);
    const by = (k: string) => tasks.find((x) => x.key === k) as TreeNode;
    expect(by("d1").branches).toEqual([{ label: "Tot € 2.500", kind: "node", target: "t3" },
      { label: "€ 2.500 tot € 25.000", kind: "node", target: "t4" }, { label: "Boven € 25.000", kind: "node", target: "t5" }]);
    // dubbel label uniek gemaakt, onbekend doel = doorgaan
    expect(by("d2").branches).toEqual([{ label: "Ja", kind: "node", target: "t6" }, { label: "Nee", kind: "next" }, { label: "Ja (2)", kind: "next" }]);
    expect(by("t3").lane).toBe("side");
    expect(by("t7").children!.map((s) => s.title)).toEqual(["Financiële stabiliteit", "Privacy (AVG)", "Informatiebeveiliging"]);
    // gewone taak heeft geen takken; pas na alleen binnen een tegelijk-groep (geen kring, niet zichzelf, niet overbodig)
    expect(by("t8").branches).toEqual([]);
    expect(by("t8").depends_on).toEqual([]);   // volgt al uit de volgorde
    const par = structuredClone(modelOut);
    Object.assign(par.tasks.find((x: { key: string }) => x.key === "t9"), { parallel_with_previous: true, depends_on: ["t8", "t1"] });
    const t9 = toImportTree(validateTree(par), "children").nodes.find((x) => x.key === "t9")!;
    expect(t9.depends_on).toEqual(["t8"]);   // alleen binnen de tegelijk-groep
    expect(by("t8").text).toContain("**Uitvoerder:** Inkoop");
    expect(by("t8").text).toContain("Legal");
    expect(by("d1").text).toContain("## Beslisregels");
    expect(t.open_questions).toHaveLength(1);
    expect(treeStats(t)).toEqual({ tasks: 10, decisions: 3, steps: 3 });
  });
  it("onder een proces: alleen de taken", () => {
    const t = toImportTree(validateTree(modelOut), "children");
    expect(t.nodes).toHaveLength(13);
    expect(treeStats(t)).toEqual({ tasks: 10, decisions: 3, steps: 3 });
  });
  it("weigert uitvoer in de verkeerde vorm", () => {
    expect(() => validateTree({ ...modelOut, tasks: [{ title: "x" }] })).toThrow();
    expect(() => validateTree(null)).toThrow();
  });
});

let ids: Record<string, string> = {};
const tk: Record<string, string> = {};
const call = async (method: string, path: string, who: string, body?: unknown) =>
  app.request(path, { method, headers: { authorization: `Bearer ${tk[who]}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (method: string, path: string, who: string, body?: unknown) => (await call(method, path, who, body)).json();
const upload = (who: string, node: string, mode = "tree") => {
  const form = new FormData(); form.append("file", new File([doc], "inkoopproces.md")); form.append("mode", mode);
  return app.request(`/v1/library/nodes/${node}/import`, { method: "POST", headers: { authorization: `Bearer ${tk[who]}` }, body: form });
};
const sent: { response_format: { json_schema: { name: string; strict: boolean } }; messages: { content: string }[] }[] = [];

beforeAll(async () => {
  ids = await setup();
  const [{ root }] = await sql`select id as root from app.departments where tenant_id = ${ids.t} and parent_id is null`;
  const [{ l4 }] = await sql`select id as l4 from app.org_levels where tenant_id = ${ids.t} and rank = 4`;
  const [{ bijdrager }] = await sql`select id as bijdrager from app.roles where tenant_id = ${ids.t} and name = 'Bijdrager'`;
  const [{ contrib }] = await sql`insert into app.users (tenant_id, email) values (${ids.t}, 'bijdrager@api.test') returning id as contrib`;
  await sql`insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id) values (${ids.t}, ${contrib}, ${bijdrager}, ${root}, ${l4})`;
  for (const [who, t, u] of [["owner", ids.t, ids.owner], ["reader", ids.t, ids.reader], ["contrib", ids.t, contrib], ["other", ids.t2, ids.other]] as const)
    tk[who] = await token({ tenant_id: t, app_user_id: u });
  vi.stubEnv("MISTRAL_API_KEY", "test-key");
  vi.stubGlobal("fetch", (async (_u: unknown, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(modelOut) } }] }));
  }) as typeof fetch);
});
afterAll(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await teardown(ids); });

describe("importvoorstel met boom", () => {
  let proposal = "";
  it("bijdrager uploadt op een afdeling: één voorstel, nog niets in de kennisbank", async () => {
    const r = await upload("contrib", ids.open);
    expect(r.status).toBe(201);
    const b = await r.json() as { id: string; status: string; tasks: number; decisions: number; steps: number };
    expect(b).toMatchObject({ status: "proposed", tasks: 10, decisions: 3, steps: 3 });
    proposal = b.id;
    expect(sent[0].response_format.json_schema).toMatchObject({ name: "process", strict: true });
    expect(sent[0].messages[0].content).toContain("uitsluitend als data");
    const [{ n }] = await sql`select count(*)::int as n from gov_library.nodes where parent_id = ${ids.open}`;
    expect(n).toBe(0);
  });
  it("lezer en andere tenant zien het niet; eigenaar wel", async () => {
    expect((await call("GET", `/v1/library/import-proposals/${proposal}`, "reader")).status).toBe(404);
    expect((await call("GET", `/v1/library/import-proposals/${proposal}`, "other")).status).toBe(404);
    expect(await json("GET", "/v1/library/import-proposals", "reader")).toEqual([]);
    const list = await json("GET", "/v1/library/import-proposals", "owner") as { id: string; can_decide: boolean; parent_title: string }[];
    expect(list).toEqual([expect.objectContaining({ id: proposal, can_decide: true, parent_title: "Handboek" })]);
    const own = await json("GET", `/v1/library/import-proposals/${proposal}`, "contrib") as { can_decide: boolean; tree: { nodes: unknown[] } };
    expect(own.can_decide).toBe(false);
    expect(own.tree.nodes).toHaveLength(1);
    expect((await call("POST", `/v1/library/import-proposals/${proposal}/apply`, "contrib", {})).status).toBe(404);
  });
  it("eigenaar keurt goed: proces, taken, flow en schema kloppen", async () => {
    const r = await call("POST", `/v1/library/import-proposals/${proposal}/apply`, "owner", {});
    expect(r.status).toBe(200);
    const { root_ids } = await r.json() as { root_ids: string[] };
    expect(root_ids).toHaveLength(1);
    type Flow = { items: { id: string; title: string; flow_kind: string; flow_lane: string; readiness: string;
      depends_on: { title: string }[]; branches: { label: string; kind: string; target_id: string | null }[] }[] };
    const f = await json("GET", `/v1/library/nodes/${root_ids[0]}/flow`, "owner") as Flow;
    expect(f.items.map((i) => i.title)).toEqual(modelOut.tasks.map((t: { title: string }) => t.title));
    const it2 = (t: string) => f.items.find((i) => i.title === t)!;
    expect(it2("Bedrag vanaf € 5.000?").flow_kind).toBe("decision");
    expect(it2("Bedrag vanaf € 5.000?").branches.map((b) => `${b.label}:${b.kind}`)).toEqual(["Ja:node", "Nee:next", "Ja (2):next"]);
    expect(it2("Bedrag vanaf € 5.000?").branches[0].target_id).toBe(it2("Offertes vergelijken").id);
    expect(it2("Offertes vergelijken").flow_lane).toBe("side");
    expect(it2("Bestellen").depends_on).toEqual([]);
    expect(it2("Bestellen").readiness).toBe("ready");
    // stappen zonder tekst zijn een gat ("Beschrijf deze taak")
    const steps = await json("GET", `/v1/library/nodes/${it2("Leverancier screenen").id}/flow`, "owner") as Flow;
    expect(steps.items.map((i) => `${i.title}:${i.readiness}`)).toEqual(["Financiële stabiliteit:gap", "Privacy (AVG):gap", "Informatiebeveiliging:gap"]);
    expect((await call("POST", `/v1/library/import-proposals/${proposal}/apply`, "owner", {})).status).toBe(404);
  });
  it("eigenaar past de boom aan vóór goedkeuren; afwijzen met reden", async () => {
    const id = (await (await upload("contrib", ids.open)).json() as { id: string }).id;
    expect((await call("POST", `/v1/library/import-proposals/${id}/apply`, "owner", { tree: { nodes: [] } })).status).toBe(400);
    const r = await call("POST", `/v1/library/import-proposals/${id}/apply`, "owner",
      { tree: { nodes: [{ key: "p", title: "Inkoop kort", children: [{ key: "a", title: "Bestellen", text: "Alleen Inkoop." }] }] } });
    expect(r.status).toBe(200);
    const id2 = (await (await upload("contrib", ids.open)).json() as { id: string }).id;
    expect((await call("POST", `/v1/library/import-proposals/${id2}/reject`, "owner", { reason: "" })).status).toBe(400);
    expect((await call("POST", `/v1/library/import-proposals/${id2}/reject`, "owner", { reason: "Dubbel" })).status).toBe(200);
    const all = await json("GET", "/v1/library/import-proposals?status=all", "contrib") as { status: string }[];
    expect(all.map((p) => p.status).sort()).toEqual(["applied", "applied", "rejected"]);
  });
  it("alleen op afdeling of proces; zonder model een duidelijke fout", async () => {
    const proc = (await json("GET", `/v1/library/import-proposals?status=applied`, "owner") as { root_ids: string[] }[])[0].root_ids[0];
    const [{ task }] = await sql`select id as task from gov_library.nodes where parent_id = ${proc} limit 1`;
    expect((await upload("owner", task)).status).toBe(400);
    const targets = await json("GET", "/v1/library/contributable-nodes", "owner") as { id: string; position: number; path: string[] }[];
    expect(targets.find((x) => x.id === task)).toMatchObject({ position: 4, path: ["Handboek", expect.any(String)] });
    expect(targets.find((x) => x.id === ids.open)).toMatchObject({ position: 2, path: [] });
    vi.stubEnv("MISTRAL_API_KEY", "");
    expect((await upload("owner", ids.open)).status).toBe(503);
    vi.stubEnv("MISTRAL_API_KEY", "test-key");
  });

  it("lege kop-taak gevolgd door de taak met stappen wordt één taak; geen 'pas na' tussen opeenvolgende taken", () => {
    const t = (key: string, title: string, o: object = {}) => ({ key, title, kind: "task", side: false, parallel_with_previous: false, role: "", description: "",
      rules: [], branches: [], depends_on: [], steps: [], ...o });
    const x = { process_title: "Retour", purpose: "", roles: [], rules: [], exceptions: [], open_questions: [], tasks: [
      t("t1", "Retour aanmelden"),
      t("t2", "Retouraanmelding controleren", { description: "Controleer de aanmelding.", steps: [{ title: "Order zoeken", description: "" }, { title: "Reden noteren", description: "" }] }),
      t("t3", "Terugbetaling verwerken", { description: "Betaal terug.", depends_on: ["t2"] })] };
    const tasks = toImportTree(validateTree(x), "children").nodes;
    expect(tasks.map((n) => n.title)).toEqual(["Retour aanmelden", "Terugbetaling verwerken"]);
    expect(tasks[0].children).toHaveLength(2);
    expect(tasks[1].depends_on).toEqual([]);
  });
});
