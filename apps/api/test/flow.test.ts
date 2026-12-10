// Procesvolgorde en beslispunten (stap 1): volgorde, soort, takken, onzichtbaar = weg, rechten = 404.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, teardown, token } from "./fixture.js";

const { app } = await import("../src/app.js");
const { sql } = await import("../src/db.js");

let ids: Record<string, string> = {};
const tk: Record<string, string> = {};
const call = async (method: string, path: string, who: string, body?: unknown) =>
  app.request(path, { method, headers: { authorization: `Bearer ${tk[who]}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (method: string, path: string, who: string, body?: unknown) => (await call(method, path, who, body)).json();
type Flow = { can_edit: boolean; items: { id: string; title: string; flow_kind: string; readiness: string;
  branches: { id: string; label: string; kind: string; target_id: string | null; end_label: string | null }[] }[] };

const n: Record<string, string> = {};

beforeAll(async () => {
  ids = await setup();
  for (const [who, t, u] of [["owner", ids.t, ids.owner], ["reader", ids.t, ids.reader], ["other", ids.t2, ids.other]] as const)
    tk[who] = await token({ tenant_id: t, app_user_id: u });
  n.proc = (await json("POST", "/v1/library/nodes", "owner", { parent_id: ids.open, title: "Inkoop" })).id;
  for (const t of ["A", "B", "C", "D"]) n[t] = (await json("POST", "/v1/library/nodes", "owner", { parent_id: n.proc, title: t })).id;
  // D alleen voor C-level: de lezer (Werknemer) ziet hem niet.
  const [{ l1 }] = await sql`select id as l1 from app.org_levels where tenant_id = ${ids.t} and rank = 1`;
  expect((await call("PATCH", `/v1/library/nodes/${n.D}`, "owner", { org_level_id: l1, visible_upward: false })).status).toBe(200);
});
afterAll(async () => { await teardown(ids); });

describe("Procesvolgorde en beslispunten", () => {
  it("eigenaar ordent, maakt een beslispunt met takken", async () => {
    expect((await call("PATCH", `/v1/library/nodes/${n.D}/flow`, "owner", { after: n.B })).status).toBe(200);
    expect((await call("PATCH", `/v1/library/nodes/${n.B}/flow`, "owner", { flow_kind: "decision" })).status).toBe(200);
    expect((await call("POST", `/v1/library/nodes/${n.B}/branches`, "owner", { label: "Ja" })).status).toBe(201);
    expect((await call("POST", `/v1/library/nodes/${n.B}/branches`, "owner", { label: "Nee", kind: "node", target_id: n.D })).status).toBe(201);
    const stop = await json("POST", `/v1/library/nodes/${n.B}/branches`, "owner", { label: "Stop", kind: "end", end_label: "Afgewezen" });
    expect(stop.kind).toBe("end");
    const f = await json("GET", `/v1/library/nodes/${n.proc}/flow`, "owner") as Flow;
    expect(f.can_edit).toBe(true);
    expect(f.items.map((i) => i.title)).toEqual(["A", "B", "D", "C"]);
    const b = f.items[1].branches;
    expect(b.map((x) => x.label)).toEqual(["Ja", "Nee", "Stop"]);
    expect(b[1].target_id).toBe(n.D);
    expect(f.items[0].readiness).toBe("gap");
    // Tak verplaatsen en verwijderen
    expect((await call("PATCH", `/v1/library/nodes/${n.B}/branches/${stop.id}`, "owner", { after: null })).status).toBe(200);
    const f2 = await json("GET", `/v1/library/nodes/${n.proc}/flow`, "owner") as Flow;
    expect(f2.items[1].branches.map((x) => x.label)).toEqual(["Stop", "Ja", "Nee"]);
    expect((await call("DELETE", `/v1/library/nodes/${n.B}/branches/${stop.id}`, "owner")).status).toBe(204);
  });

  it("ongeldige invoer: tak op gewone taak, flow op een kast", async () => {
    expect((await call("POST", `/v1/library/nodes/${n.A}/branches`, "owner", { label: "X" })).status).toBe(400);
    expect((await call("GET", `/v1/library/nodes/${ids.open}/flow`, "owner")).status).toBe(404);
    expect((await call("PATCH", `/v1/library/nodes/${ids.open}/flow`, "owner", { flow_kind: "decision" })).status).toBe(400);
  });

  it("lezer: onzichtbare taak valt weg, tak springt eroverheen; wijzigen = 404", async () => {
    const f = await json("GET", `/v1/library/nodes/${n.proc}/flow`, "reader") as Flow;
    expect(f.can_edit).toBe(false);
    expect(f.items.map((i) => i.title)).toEqual(["A", "B", "C"]);
    const nee = f.items[1].branches.find((x) => x.label === "Nee")!;
    expect(nee.target_id).toBe(n.C);
    expect(JSON.stringify(f)).not.toContain(n.D);
    expect((await call("PATCH", `/v1/library/nodes/${n.C}/flow`, "reader", { after: null })).status).toBe(404);
    expect((await call("POST", `/v1/library/nodes/${n.B}/branches`, "reader", { label: "Misschien" })).status).toBe(404);
    expect((await call("PATCH", `/v1/library/nodes/${n.D}/flow`, "reader", { after: null })).status).toBe(404);
  });

  it("andere tenant ziet en raakt niets", async () => {
    expect((await call("GET", `/v1/library/nodes/${n.proc}/flow`, "other")).status).toBe(404);
    expect((await call("PATCH", `/v1/library/nodes/${n.A}/flow`, "other", { after: null })).status).toBe(404);
    expect((await call("POST", `/v1/library/nodes/${n.B}/branches`, "other", { label: "X" })).status).toBe(404);
  });
});
