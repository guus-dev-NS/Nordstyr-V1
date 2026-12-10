// Rollenbouwer-API: alleen voor access.manage, alles binnen de eigen tenant, rechten werken direct door.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, teardown, token } from "./fixture.js";

const { app } = await import("../src/app.js");

let ids: Record<string, string> = {};
let adminTk = "", readerTk = "";
const call = async (method: string, path: string, tk: string, body?: unknown) =>
  app.request(path, { method, headers: { authorization: `Bearer ${tk}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (method: string, path: string, tk: string, body?: unknown) => (await call(method, path, tk, body)).json();

beforeAll(async () => {
  ids = await setup();
  adminTk = await token({ tenant_id: ids.t, app_user_id: ids.admin });
  readerTk = await token({ tenant_id: ids.t, app_user_id: ids.reader });
});
afterAll(async () => { await teardown(ids); });

describe("Rollenbouwer-API", () => {
  it("bestaat niet voor gebruikers zonder access.manage", async () => {
    for (const path of ["/v1/admin/roles", "/v1/admin/users", "/v1/admin/departments"]) {
      expect((await call("GET", path, readerTk)).status).toBe(404);
    }
    expect((await call("POST", "/v1/admin/roles", readerTk, { name: "Hack" })).status).toBe(404);
  });

  it("catalogus toont alleen rechten van kern en ingeschakelde modules", async () => {
    const codes = (await json("GET", "/v1/admin/permissions", adminTk)).map((p: { code: string }) => p.code);
    expect(codes).toContain("access.manage");
    expect(codes).toContain("node.read");
  });

  it("bouwt een hiërarchie: afdeling, niveau, eigen rol met rechten, toewijzing", async () => {
    const depts = await json("GET", "/v1/admin/departments", adminTk);
    const root = depts.find((d: { parent_id: string | null }) => d.parent_id === null).id;
    const sales = await json("POST", "/v1/admin/departments", adminTk, { name: "Sales", parent_id: root });
    expect(sales).toMatchObject({ name: "Sales", parent_id: root });

    const level = await json("POST", "/v1/admin/levels", adminTk, { name: "Teamlead", rank: 5 });
    const role = await json("POST", "/v1/admin/roles", adminTk, {
      name: "Sales lezer", permissions: [{ code: "node.read", scope: "department_tree" }] });
    expect(role.permissions).toEqual([{ code: "node.read", scope: "department_tree" }]);

    const res = await call("POST", "/v1/admin/assignments", adminTk,
      { user_id: ids.reader, role_id: role.id, department_id: sales.id, org_level_id: level.id });
    expect(res.status).toBe(201);
    const mine = await json("GET", `/v1/admin/assignments?user=${ids.reader}`, adminTk);
    expect(mine.map((a: { role: string }) => a.role).sort()).toEqual(["Lezer", "Sales lezer"]);
  });

  it("rechten van een rol vervangen werkt direct door in wat iemand ziet", async () => {
    const lezer = (await json("GET", "/v1/admin/roles", adminTk)).find((r: { name: string }) => r.name === "Lezer");
    const before = await json("GET", `/v1/admin/users/${ids.reader}/access`, adminTk);
    expect(before.items.map((i: { id: string }) => i.id)).toContain(ids.open);

    const roles = await json("GET", "/v1/admin/roles", adminTk);
    const salesLezer = roles.find((r: { name: string }) => r.name === "Sales lezer");
    await call("PUT", `/v1/admin/roles/${salesLezer.id}/permissions`, adminTk, []);
    await call("PUT", `/v1/admin/roles/${lezer.id}/permissions`, adminTk, []);
    const after = await json("GET", `/v1/admin/users/${ids.reader}/access`, adminTk);
    expect(after.items).toEqual([]);
    expect((await call("GET", `/v1/nodes/${ids.open}`, readerTk)).status).toBe(404);

    await call("PUT", `/v1/admin/roles/${lezer.id}/permissions`, adminTk, [{ code: "node.read", scope: "department_tree" }]);
    expect((await call("GET", `/v1/nodes/${ids.open}`, readerTk)).status).toBe(200);
  });

  it("wie-ziet-wat verbergt titels die de beheerder zelf niet mag lezen", async () => {
    const access = await json("GET", `/v1/admin/users/${ids.owner}/access`, adminTk);
    expect(access.items.length).toBeGreaterThan(0);
    expect(access.items.every((i: { title: string | null }) => i.title === null)).toBe(true);
  });

  it("startrollen blijven bestaan, onbekend recht en dubbele naam worden geweigerd", async () => {
    const lezer = (await json("GET", "/v1/admin/roles", adminTk)).find((r: { name: string }) => r.name === "Lezer");
    expect((await call("DELETE", `/v1/admin/roles/${lezer.id}`, adminTk)).status).toBe(400);
    expect((await call("POST", "/v1/admin/roles", adminTk, { name: "X", permissions: [{ code: "bestaat.niet", scope: "organization" }] })).status).toBe(400);
    expect((await call("POST", "/v1/admin/roles", adminTk, { name: "Lezer" })).status).toBe(409);
  });

  it("kan niets van een andere tenant raken", async () => {
    const otherRoles = await json("GET", "/v1/admin/roles", await token({ tenant_id: ids.t2, app_user_id: ids.other }));
    const foreign = otherRoles[0].id;
    expect((await call("PATCH", `/v1/admin/roles/${foreign}`, adminTk, { name: "Gekaapt" })).status).toBe(404);
    expect((await call("DELETE", `/v1/admin/assignments/${foreign}`, adminTk)).status).toBe(404);
    expect((await call("GET", `/v1/admin/users/${ids.other}/access`, adminTk)).status).toBe(404);
    expect((await call("POST", "/v1/admin/assignments", adminTk, { user_id: ids.other, role_id: foreign })).status).toBe(400);
  });

  it("gebruikers deactiveren: niet jezelf, wel een ander, en die is dan uitgelogd", async () => {
    expect((await call("PATCH", `/v1/admin/users/${ids.admin}`, adminTk, { status: "deactivated" })).status).toBe(400);
    expect((await call("PATCH", `/v1/admin/users/${ids.reader}`, adminTk, { status: "deactivated" })).status).toBe(200);
    expect((await call("GET", "/v1/me", readerTk)).status).toBe(401);
    await call("PATCH", `/v1/admin/users/${ids.reader}`, adminTk, { status: "active" });
  });
  it("verwijdert een niveau dat in gebruik is; de hoofdafdeling geeft een nette melding", async () => {
    const level = await json("POST", "/v1/admin/levels", adminTk, { name: "Tijdelijk", rank: 7 });
    const lezer = (await json("GET", "/v1/admin/roles", adminTk)).find((r: { name: string }) => r.name === "Lezer");
    await call("POST", "/v1/admin/assignments", adminTk, { user_id: ids.reader, role_id: lezer.id, department_id: null, org_level_id: level.id });
    expect((await call("DELETE", `/v1/admin/levels/${level.id}`, adminTk)).status).toBe(204);

    const root = (await json("GET", "/v1/admin/departments", adminTk)).find((d: { parent_id: string | null }) => d.parent_id === null);
    const res = await call("DELETE", `/v1/admin/departments/${root.id}`, adminTk);
    expect(res.status).toBe(400);
    expect((await res.json()).message).toMatch(/^De hoofdafdeling heeft nog onderliggende afdelingen/);
  });
});
