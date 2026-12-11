// Eigenaar (mens) en uitvoerder (collega of AI-agent) per niveau; AI-agents beheren met tenant.settings.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, teardown, token } from "./fixture.js";

const { app } = await import("../src/app.js");
const { sql } = await import("../src/db.js");

let ids: Record<string, string> = {};
const tk: Record<string, string> = {};
const call = (method: string, path: string, who: string, body?: unknown) =>
  app.request(path, { method, headers: { authorization: `Bearer ${tk[who]}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (method: string, path: string, who: string, body?: unknown) => (await call(method, path, who, body)).json();
let proc = "", taak = "", bot = "";

beforeAll(async () => {
  ids = await setup();
  for (const [who, t, u] of [["owner", ids.t, ids.owner], ["reader", ids.t, ids.reader], ["admin", ids.t, ids.admin],
    ["other", ids.t2, ids.other]] as const) tk[who] = await token({ tenant_id: t, app_user_id: u });
  const [{ root }] = await sql`select id as root from app.departments where tenant_id = ${ids.t} and parent_id is null`;
  const k = await json("POST", "/v1/library/nodes", "owner", { title: "Inkoop", department_id: root });
  proc = (await json("POST", "/v1/library/nodes", "owner", { title: "Bestellen", parent_id: k.id })).id;
  taak = (await json("POST", "/v1/library/nodes", "owner", { title: "Aanvragen", parent_id: proc })).id;
});
afterAll(async () => { await teardown(ids); });

describe("AI-agents en uitvoerder", () => {
  it("agents: beheerder maakt en wijzigt, lezer ziet alleen, andere tenant ziet niets", async () => {
    const r = await call("POST", "/v1/agents", "admin", { name: "Inkoopbot", model: "Copilot Studio" });
    expect(r.status).toBe(201);
    bot = (await r.json()).id;
    expect((await call("POST", "/v1/agents", "admin", { name: "inkoopbot" })).status).toBe(409);
    expect((await call("POST", "/v1/agents", "reader", { name: "Stiekem" })).status).toBe(404);
    expect((await call("PATCH", `/v1/agents/${bot}`, "reader", { name: "x" })).status).toBe(404);
    expect(await json("GET", "/v1/agents", "reader")).toMatchObject({ can_manage: false, agents: [{ name: "Inkoopbot" }] });
    expect((await json("GET", "/v1/agents", "other")).agents).toEqual([]);
    expect(await json("PATCH", `/v1/agents/${bot}`, "admin", { description: "Maakt bestelaanvragen" }))
      .toMatchObject({ name: "Inkoopbot", description: "Maakt bestelaanvragen", status: "active" });
  });

  it("uitvoerder: eigenaar zet agent op proces, taak erft; collega op taak; lezer niet", async () => {
    const p = await json("PATCH", `/v1/library/nodes/${proc}`, "owner", { performer: { kind: "agent", id: bot } });
    expect(p.people.performer).toMatchObject({ kind: "agent", name: "Inkoopbot", via: null });
    expect(p.people.owner).toMatchObject({ kind: "user", via: null });
    const page = await json("GET", `/v1/nodes/${taak}`, "owner");
    expect(page.people.performer).toMatchObject({ kind: "agent", via: "Proces" });
    const flow = await json("GET", `/v1/library/nodes/${proc}/flow`, "owner");
    expect(flow.items[0].people.performer).toMatchObject({ name: "Inkoopbot", via: "Proces" });
    const t = await json("PATCH", `/v1/library/nodes/${taak}`, "owner", { performer: { kind: "user", id: ids.reader } });
    expect(t.people.performer).toMatchObject({ kind: "user", via: null });
    expect((await call("PATCH", `/v1/library/nodes/${proc}`, "reader", { performer: null })).status).toBe(404);
    expect((await json("PATCH", `/v1/library/nodes/${taak}`, "owner", { performer: null })).people.performer.via).toBe("Proces");
  });

  it("buiten dienst gestelde of onbekende agent kan niet; verwijderen maakt uitvoerder leeg", async () => {
    await json("PATCH", `/v1/agents/${bot}`, "admin", { status: "retired" });
    await call("PATCH", `/v1/library/nodes/${proc}`, "owner", { performer: null });
    expect((await call("PATCH", `/v1/library/nodes/${proc}`, "owner", { performer: { kind: "agent", id: bot } })).status).toBeGreaterThanOrEqual(400);
    await json("PATCH", `/v1/agents/${bot}`, "admin", { status: "active" });
    await json("PATCH", `/v1/library/nodes/${proc}`, "owner", { performer: { kind: "agent", id: bot } });
    expect((await call("DELETE", `/v1/agents/${bot}`, "reader")).status).toBe(404);
    expect((await call("DELETE", `/v1/agents/${bot}`, "admin")).status).toBe(204);
    expect((await json("GET", `/v1/library/nodes/${proc}`, "owner")).people.performer).toBeNull();
  });
});
