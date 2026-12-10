// Audit trail: alleen met audit.read, alleen de eigen tenant, inhoud van de bibliotheek afgeschermd.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, teardown, token } from "./fixture.js";

const { app } = await import("../src/app.js");

let ids: Record<string, string> = {};
const tk: Record<string, string> = {};
const get = (path: string, who: string) => app.request(path, { headers: { authorization: `Bearer ${tk[who]}` } });

type Item = { id: string; table: string; object_id: string; action: string; changed: string[]; after: Record<string, unknown> | null };

beforeAll(async () => {
  ids = await setup();
  for (const [who, t, u] of [["admin", ids.t, ids.admin], ["reader", ids.t, ids.reader], ["other", ids.t2, ids.other]] as const)
    tk[who] = await token({ tenant_id: t, app_user_id: u });
});
afterAll(async () => { await teardown(ids); });

describe("Audit trail", () => {
  it("zonder audit.read bestaat het niet (404)", async () => {
    expect((await get("/v1/audit", "reader")).status).toBe(404);
    expect((await get("/v1/audit/facets", "reader")).status).toBe(404);
    const me = await (await get("/v1/me", "reader")).json();
    expect(me.can.audit_read).toBe(false);
  });

  it("beheerder ziet de eigen tenant, inhoud van de bibliotheek afgeschermd", async () => {
    const r = await (await get("/v1/audit?limit=200", "admin")).json() as { items: Item[] };
    expect(r.items.length).toBeGreaterThan(0);
    expect(r.items.some((i) => i.object_id === ids.other)).toBe(false);
    const version = r.items.find((i) => i.table === "gov_library.node_versions");
    expect(version?.after?.content).toBe("(afgeschermd)");
    const node = r.items.find((i) => i.table === "gov_library.nodes" && i.object_id === ids.geheim);
    expect(node?.after?.title).toBe("(afgeschermd)");
    const user = r.items.find((i) => i.table === "app.users" && i.object_id === ids.reader);
    expect(user?.after?.email).toBe("lezer@api.test");
  });

  it("filtert op tabel en bladert met een cursor zonder dubbele of gemiste rijen", async () => {
    const all = (await (await get("/v1/audit?limit=200", "admin")).json() as { items: Item[] }).items;
    const seen: string[] = [];
    let next: string | null = null;
    do {
      const page = await (await get(`/v1/audit?limit=3${next ? `&before=${next}` : ""}`, "admin")).json() as { items: Item[]; next: string | null };
      seen.push(...page.items.map((i) => i.id));
      next = page.next;
    } while (next);
    expect(seen).toEqual(all.map((i) => i.id));
    const users = (await (await get("/v1/audit?table=app.users", "admin")).json() as { items: Item[] }).items;
    expect(users.length).toBeGreaterThan(0);
    expect(users.every((i) => i.table === "app.users")).toBe(true);
    expect((await get("/v1/audit?table=x;drop", "admin")).status).toBe(400);
  });

  it("CSV-export met kopregel", async () => {
    const r = await get("/v1/audit?format=csv", "admin");
    expect(r.headers.get("content-type")).toContain("text/csv");
    expect((await r.text()).split("\r\n")[0]).toContain("tijdstip,actie,tabel");
  });

  it("andere tenant ziet niets van deze tenant", async () => {
    const r = await (await get("/v1/audit?limit=200", "other")).json() as { items: Item[] };
    expect(r.items.some((i) => [ids.reader, ids.owner, ids.open].includes(i.object_id))).toBe(false);
  });
});
