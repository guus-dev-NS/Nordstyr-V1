// Richtlijnen & bronnen (/v1/reference): kasten alleen access.manage, eigenaar publiceert, iedereen leest en stelt voor,
// andere tenant en uitgeschakelde module = 404.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setModule, setup, teardown, token } from "./fixture.js";

const { app } = await import("../src/app.js");

let ids: Record<string, string> = {};
const tk: Record<string, string> = {};
const call = async (method: string, path: string, who: string, body?: unknown) =>
  app.request(path, { method, headers: { authorization: `Bearer ${tk[who]}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (method: string, path: string, who: string, body?: unknown) => (await call(method, path, who, body)).json();

beforeAll(async () => {
  ids = await setup();
  for (const [who, t, u] of [["owner", ids.t, ids.owner], ["reader", ids.t, ids.reader], ["admin", ids.t, ids.admin],
    ["other", ids.t2, ids.other]] as const) tk[who] = await token({ tenant_id: t, app_user_id: u });
});
afterAll(async () => { await teardown(ids); });

describe("Richtlijnen & bronnen", () => {
  let cab = "", item = "";

  it("alleen access.manage maakt een afdeling; eigenaar uit eigen tenant", async () => {
    expect((await call("POST", "/v1/reference/cabinets", "owner", { name: "HR", category: "hr", owner_user_id: ids.owner })).status).toBe(404);
    expect((await call("POST", "/v1/reference/cabinets", "admin", { name: "HR", owner_user_id: ids.other })).status).toBe(404);
    const r = await call("POST", "/v1/reference/cabinets", "admin", { name: "HR", category: "hr", owner_user_id: ids.owner });
    expect(r.status).toBe(201);
    cab = (await r.json()).id;
    expect((await call("POST", "/v1/reference/cabinets", "admin", { name: "HR", owner_user_id: ids.owner })).status).toBe(409);
    expect((await json("GET", "/v1/me", "owner")).can.reference_owner).toBe(true);
    expect((await json("GET", "/v1/me", "reader")).can.reference_owner).toBe(false);
    const list = await json("GET", "/v1/reference/cabinets", "reader");
    expect(list).toMatchObject({ can_manage: false, cabinets: [{ name: "HR", category: "hr", owns: false, items: 0 }] });
  });

  it("kasteigenaar maakt onderwerp, publiceert en legt bron vast; lezer niet", async () => {
    expect((await call("POST", `/v1/reference/cabinets/${cab}/items`, "reader", { title: "Verlof" })).status).toBe(404);
    const r = await call("POST", `/v1/reference/cabinets/${cab}/items`, "owner", { title: "Verlof" });
    expect(r.status).toBe(201);
    item = (await r.json()).id;
    expect(await json("POST", `/v1/reference/items/${item}/versions`, "owner", { content: { format: "markdown", text: "25 dagen" } }))
      .toMatchObject({ version: 1, status: "draft" });
    expect((await call("POST", `/v1/reference/items/${item}/versions/1/publish`, "reader")).status).toBe(404);
    expect((await call("POST", `/v1/reference/items/${item}/versions/1/publish`, "owner")).status).toBe(200);
    expect((await call("POST", `/v1/reference/items/${item}/sources`, "owner", { system: "AFAS", label: "Regeling", ref: "http://x.test" })).status).toBe(400);
    expect((await call("POST", `/v1/reference/items/${item}/sources`, "owner", { system: "AFAS", label: "Regeling", ref: "https://x.test/v" })).status).toBe(201);
    expect((await call("POST", `/v1/reference/items/${item}/sources`, "reader", { system: "X", label: "Y", ref: "https://y.test" })).status).toBe(404);
  });

  it("lezer leest gepubliceerd en dient voorstel in; eigenaar wijst af", async () => {
    expect(await json("POST", `/v1/reference/items/${item}/versions`, "reader", { content: { text: "30 dagen" }, status: "proposed", note: "cao" }))
      .toMatchObject({ version: 2, status: "proposed" });
    const seen = await json("GET", `/v1/reference/items/${item}`, "reader") as { owns: boolean; versions: { version: number }[]; sources: unknown[] };
    expect(seen.owns).toBe(false);
    expect(seen.versions.map((v) => v.version)).toEqual([2, 1]);   // eigen voorstel + gepubliceerd
    expect(seen.sources.length).toBe(1);
    expect((await call("POST", `/v1/reference/items/${item}/versions/2/reject`, "reader", { reason: "nee" })).status).toBe(404);
    expect(await json("POST", `/v1/reference/items/${item}/versions/2/reject`, "owner", { reason: "Nog niet in cao" }))
      .toMatchObject({ status: "rejected" });
    const ov = await json("GET", `/v1/reference/cabinets/${cab}/items`, "reader");
    expect(ov.items[0]).toMatchObject({ title: "Verlof", published_version: 1, owns: false });
  });

  it("context-test levert het onderwerp als guardrail", async () => {
    const r = await json("POST", "/v1/context-test", "reader", { question: "Hoeveel verlof?" });
    expect(r.guardrails.map((g: { title: string }) => g.title)).toEqual(["Verlof"]);
  });

  it("andere tenant en uitgeschakelde module: 404", async () => {
    expect((await call("GET", `/v1/reference/items/${item}`, "other")).status).toBe(404);
    expect((await json("GET", "/v1/reference/cabinets", "other")).cabinets).toEqual([]);
    expect((await call("DELETE", `/v1/reference/cabinets/${cab}`, "owner")).status).toBe(404);
    await setModule(ids.t, "ref_data", false);
    try {
      expect((await call("GET", "/v1/reference/cabinets", "admin")).status).toBe(404);
      const r = await json("POST", "/v1/context-test", "reader", { question: "Hoeveel verlof?" });
      expect(r.guardrails).toEqual([]);
    } finally { await setModule(ids.t, "ref_data", true); }
    expect((await call("DELETE", `/v1/reference/cabinets/${cab}`, "admin")).status).toBe(204);
  });
});
