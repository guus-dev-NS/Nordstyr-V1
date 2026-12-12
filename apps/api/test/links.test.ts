// Kennisverbanden (/v1/links) en neutrale graaf (/v1/graph): voorstel, beslissen door bron-eigenaar, onzichtbaar = 404,
// graaf met ladder als part_of en alleen een aantal verborgen items, andere tenant ziet niets.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, teardown, token } from "./fixture.js";

const { app } = await import("../src/app.js");
const { sql } = await import("../src/db.js");

let ids: Record<string, string> = {};
let proc = "";
let item = "";
const tk: Record<string, string> = {};
const call = async (method: string, path: string, who: string, body?: unknown) =>
  app.request(path, { method, headers: { authorization: `Bearer ${tk[who]}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) });

beforeAll(async () => {
  ids = await setup();
  for (const [who, t, u] of [["owner", ids.t, ids.owner], ["reader", ids.t, ids.reader], ["admin", ids.t, ids.admin],
    ["other", ids.t2, ids.other]] as const) tk[who] = await token({ tenant_id: t, app_user_id: u });
  // Beheerder is niet automatisch lezer: geef hem leesrecht, zodat hij als eigenaar van de richtlijn bezwaar kan maken.
  await sql`insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
    select ${ids.t}, ${ids.admin}, r.id, d.id, l.id from app.roles r, app.departments d, app.org_levels l
    where r.tenant_id = ${ids.t} and r.name = 'Lezer' and d.tenant_id = ${ids.t} and d.parent_id is null
      and l.tenant_id = ${ids.t} and l.rank = 4`;
  const [{ lt }] = await sql`select id as lt from gov_library.level_types where tenant_id = ${ids.t} and position = 3`;
  [{ proc }] = await sql`insert into gov_library.nodes (tenant_id, level_type_id, parent_id, title)
    values (${ids.t}, ${lt}, ${ids.open}, 'Inwerken') returning id as proc`;
  const [{ cab }] = await sql`insert into ref_data.cabinets (tenant_id, name, category, owner_user_id)
    values (${ids.t}, 'HR', 'hr', ${ids.admin}) returning id as cab`;
  [{ item }] = await sql`insert into ref_data.items (tenant_id, cabinet_id, title) values (${ids.t}, ${cab}, 'Privacybeleid') returning id as item`;
});
afterAll(async () => { await teardown(ids); });

describe("verbanden", () => {
  let link = "";
  it("lezer stelt een verband voor tussen kennisbank en richtlijn", async () => {
    const r = await call("POST", "/v1/links", "reader", { from_id: proc, to_id: item, kind: "complies_with", note: "AVG" });
    expect(r.status).toBe(201);
    const b = await r.json();
    expect(b).toMatchObject({ from_module: "gov_library", to_module: "ref_data", status: "proposed", origin: "user" });
    link = b.id;
    expect((await call("POST", "/v1/links", "reader", { from_id: proc, to_id: item, kind: "complies_with" })).status).toBe(409);
  });

  it("onzichtbaar of onbekend punt = 404, onbekende soort = 400", async () => {
    expect((await call("POST", "/v1/links", "reader", { from_id: proc, to_id: ids.geheim, kind: "see_also" })).status).toBe(404);
    expect((await call("POST", "/v1/links", "reader", { from_id: proc, to_id: crypto.randomUUID(), kind: "see_also" })).status).toBe(404);
    expect((await call("POST", "/v1/links", "reader", { from_id: proc, to_id: item, kind: "decided_by" })).status).toBe(400);
    expect((await call("GET", `/v1/links?item=${ids.geheim}`, "reader")).status).toBe(404);
  });

  it("lezer keurt niet goed; bron-eigenaar wel", async () => {
    expect((await call("POST", `/v1/links/${link}/decide`, "reader", { status: "active" })).status).toBe(400);
    const r = await call("POST", `/v1/links/${link}/decide`, "owner", { status: "active" });
    expect(r.status).toBe(200);
    expect((await r.json()).status).toBe("active");
  });

  it("verbanden van een item met titels", async () => {
    const b = await (await call("GET", `/v1/links?item=${item}`, "reader")).json();
    expect(b.kinds).toContain("feeds_into");
    expect(b.links).toHaveLength(1);
    expect(b.links[0]).toMatchObject({ from_title: "Inwerken", to_title: "Privacybeleid", status: "active" });
  });

  it("doel-eigenaar maakt bezwaar", async () => {
    const r = await call("POST", `/v1/links/${link}/decide`, "admin", { status: "objected", note: "verouderd" });
    expect(r.status).toBe(200);
    expect((await r.json()).review_note).toBe("verouderd");
  });

  it("andere tenant ziet niets", async () => {
    expect((await call("GET", `/v1/links?item=${item}`, "other")).status).toBe(404);
    expect((await call("POST", `/v1/links/${link}/decide`, "other", { status: "retired" })).status).toBe(404);
  });
});

describe("graaf", () => {
  it("geeft knopen, ladder als part_of, verbanden en alleen een aantal verborgen items", async () => {
    const g = await (await call("GET", "/v1/graph", "reader")).json();
    const nodeIds = g.nodes.map((n: { id: string }) => n.id);
    expect(nodeIds).toEqual(expect.arrayContaining([ids.open, proc, item]));
    expect(nodeIds).not.toContain(ids.geheim);
    expect(g.nodes.find((n: { id: string }) => n.id === proc)).toMatchObject({ module: "gov_library", parent_id: ids.open,
      group: { id: ids.open, name: "Handboek" } });
    expect(g.nodes.find((n: { id: string }) => n.id === item).group.name).toBe("HR");
    expect(g.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: proc, to: ids.open, kind: "part_of", derived: true }),
      expect.objectContaining({ from: proc, to: item, kind: "complies_with", status: "objected", derived: false }),
    ]));
    expect(g.hidden).toEqual(expect.arrayContaining([{ module: "gov_library", count: 1 }]));
    expect(JSON.stringify(g)).not.toContain(ids.geheim);
  });

  it("status=active laat bezwaar weg", async () => {
    const g = await (await call("GET", "/v1/graph?status=active", "reader")).json();
    expect(g.edges.filter((e: { derived: boolean }) => !e.derived)).toHaveLength(0);
  });

  it("andere tenant krijgt een lege graaf", async () => {
    const g = await (await call("GET", "/v1/graph", "other")).json();
    expect(g.nodes.map((n: { id: string }) => n.id)).not.toContain(proc);
    expect(g.edges).toHaveLength(0);
  });
});
