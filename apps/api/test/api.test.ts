// Integratietest tegen een database met alle migraties (scripts/db-test.sh draait die eerst).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setModule, setup, teardown, token } from "./fixture.js";

const { app } = await import("../src/app.js");
const get = async (path: string, bearer?: string) =>
  app.request(path, { headers: bearer ? { authorization: `Bearer ${bearer}` } : {} });

let ids: Record<string, string> = {};
beforeAll(async () => { ids = await setup(); });
afterAll(async () => { await teardown(ids); });

describe("API", () => {
  it("weigert zonder of met ongeldig token", async () => {
    expect((await get("/v1/me")).status).toBe(401);
    expect((await get("/v1/me", "rommel")).status).toBe(401);
    const noClaims = await token({ sub: "x" });
    expect((await get("/v1/me", noClaims)).status).toBe(401);
  });

  it("weigert gebruiker die niet bij de tenant uit het token hoort", async () => {
    const mixed = await token({ tenant_id: ids.t, app_user_id: ids.other });
    expect((await get("/v1/me", mixed)).status).toBe(401);
  });

  it("geeft profiel met rollen", async () => {
    const res = await get("/v1/me", await token({ tenant_id: ids.t, app_user_id: ids.reader }));
    expect(res.status).toBe(200);
    const me = await res.json();
    expect(me.roles[0]).toMatchObject({ role: "Lezer", level: "Werknemer" });
    expect(me.can).toEqual({ access_manage: false, users_manage: false, tenant_settings: false, audit_read: false, reference_owner: false });
  });

  it("levert zichtbare pagina met gepubliceerde versie", async () => {
    const res = await get(`/v1/nodes/${ids.open}`, await token({ tenant_id: ids.t, app_user_id: ids.reader }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ title: "Handboek", version: 1, content: { stappen: ["Welkom"] } });
  });

  it("onzichtbaar en onbekend geven allebei 404", async () => {
    const tk = await token({ tenant_id: ids.t, app_user_id: ids.reader });
    expect((await get(`/v1/nodes/${ids.geheim}`, tk)).status).toBe(404);
    expect((await get(`/v1/nodes/00000000-0000-0000-0000-000000000000`, tk)).status).toBe(404);
    expect((await get(`/v1/nodes/geen-uuid`, tk)).status).toBe(404);
  });

  it("lijst toont alleen zichtbare kasten", async () => {
    const res = await get("/v1/nodes", await token({ tenant_id: ids.t, app_user_id: ids.reader }));
    expect((await res.json()).map((n: { title: string }) => n.title)).toEqual(["Handboek"]);
  });

  it("lijst geeft status, eigenaar en bijgewerkt voor de tabelweergave", async () => {
    const [n] = await (await get("/v1/nodes", await token({ tenant_id: ids.t, app_user_id: ids.reader }))).json();
    expect(["draft", "proposed", "published", "review_due"]).toContain(n.status);
    expect(typeof n.updated_at).toBe("string");
    expect(n).toHaveProperty("owner");
  });

  it("governance-module uit = geen inhoud, ook niet via id", async () => {
    const tk = await token({ tenant_id: ids.t, app_user_id: ids.reader });
    await setModule(ids.t, "gov_library", false);
    try {
      expect(await (await get("/v1/nodes", tk)).json()).toEqual([]);
      expect((await get(`/v1/nodes/${ids.open}`, tk)).status).toBe(404);
    } finally {
      await setModule(ids.t, "gov_library", true);
    }
    expect((await get(`/v1/nodes/${ids.open}`, tk)).status).toBe(200);
  });

  it("meldingen: kern-endpoint; zonder governance-module lege lijst", async () => {
    const tk = await token({ tenant_id: ids.t, app_user_id: ids.reader });
    expect((await (await get("/v1/notifications", tk)).json()).items).toBeInstanceOf(Array);
    await setModule(ids.t, "gov_library", false);
    try { expect(await (await get("/v1/notifications", tk)).json()).toEqual({ items: [], unread: 0 }); } finally { await setModule(ids.t, "gov_library", true); }
  });

  it("methodiek: lagen met vlaggen; zonder governance-module 404", async () => {
    const tk = await token({ tenant_id: ids.t, app_user_id: ids.reader });
    const m = await (await get("/v1/methodology", tk)).json();
    expect(m.module).toBe("gov_library");
    expect(m.levels.map((l: { position: number }) => l.position)).toEqual([1, 2, 3, 4, 5]);
    expect(m.levels.filter((l: { has_flow: boolean }) => l.has_flow).map((l: { position: number }) => l.position)).toEqual([4, 5]);
    expect(m.levels[0]).toMatchObject({ org_wide: true, children: [2] });
    expect(m.levels[4].children).toEqual([]);
    await setModule(ids.t, "gov_library", false);
    try { expect((await get("/v1/methodology", tk)).status).toBe(404); } finally { await setModule(ids.t, "gov_library", true); }
  });

  it("CORS alleen voor de ingestelde webapp-origin", async () => {
    const ok = await app.request("/v1/me", { method: "OPTIONS", headers: { origin: "http://localhost:5173", "access-control-request-method": "GET" } });
    expect(ok.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    const bad = await app.request("/v1/me", { method: "OPTIONS", headers: { origin: "https://evil.test", "access-control-request-method": "GET" } });
    expect(bad.headers.get("access-control-allow-origin")).toBeNull();
  });
});
