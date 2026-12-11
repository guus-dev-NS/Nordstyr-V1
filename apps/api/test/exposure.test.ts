// Wat AI krijgt: regels per item, koppeling en rol gelden in alle MCP-tools, ook voor alles onder het item.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, teardown, token } from "./fixture.js";

const { mcp } = await import("../src/mcp.js");
const { app } = await import("../src/app.js");
const { sql } = await import("../src/db.js");

const COPILOT = "11111111-1111-4111-8111-111111111111";
const STRICT = "22222222-2222-4222-8222-222222222222";
let ids: Record<string, string> = {};
let child = "";
let cab = "";

beforeAll(async () => {
  ids = await setup();
  const [{ lt }] = await sql`select id as lt from gov_library.level_types where tenant_id = ${ids.t} and position = 3`;
  [{ child }] = await sql`insert into gov_library.nodes (tenant_id, level_type_id, parent_id, title)
    values (${ids.t}, ${lt}, ${ids.open}, 'Welkomstproces') returning id as child`;
  await sql`insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by)
    values (${ids.t}, ${child}, 1, 'published', ${sql.json({ format: "markdown", text: "Welkom nieuwe collega" })}, ${ids.owner})`;
  [{ cab }] = await sql`insert into ref_data.cabinets (tenant_id, name, category, owner_user_id)
    values (${ids.t}, 'Legal', 'legal', ${ids.admin}) returning id as cab`;
  const [{ item }] = await sql`insert into ref_data.items (tenant_id, cabinet_id, title) values (${ids.t}, ${cab}, 'Welkom contract') returning id as item`;
  await sql`insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
    values (${ids.t}, ${item}, 1, 'published', ${sql.json({ format: "markdown", text: "Welkom: tekenen voor dag 1." })}, ${ids.admin})`;
  // Regels (als platform, buiten RLS): Handboek geblokkeerd voor Copilot, Legal voor alle AI; STRICT = allowlist.
  await sql`insert into app.ai_exposure_rules (tenant_id, item_id, client_id, effect) values
    (${ids.t}, ${ids.open}, ${COPILOT}, 'block'), (${ids.t}, ${cab}, null, 'block')`;
  await sql`insert into app.ai_client_policies (tenant_id, client_id, mode) values (${ids.t}, ${STRICT}, 'allowlist')`;
});
afterAll(async () => { await teardown(ids); });

async function connect(claims: Record<string, string>) {
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("http://mcp.test/mcp"), {
    requestInit: { headers: { authorization: `Bearer ${await token(claims)}` } },
    fetch: async (url, init) => mcp.request(new Request(url, init)),
  }));
  return client;
}
const call = async (c: Client, name: string, args: Record<string, unknown>) => {
  const r = await c.callTool({ name, arguments: args }) as { content: { text: string }[]; isError?: boolean };
  return { data: JSON.parse(r.content[0].text), isError: r.isError };
};
const titles = (rows: { title: string }[]) => rows.map((r) => r.title);

describe("wat AI krijgt", () => {
  it("zonder regels voor deze koppeling: alles wat de gebruiker mag lezen, behalve wat voor alle AI geblokkeerd is", async () => {
    const c = await connect({ tenant_id: ids.t, app_user_id: ids.reader, client_id: "33333333-3333-4333-8333-333333333333" });
    expect((await call(c, "get_page", { id: child })).data.title).toBe("Welkomstproces");
    expect(titles((await call(c, "get_guardrails", {})).data)).toEqual([]);
  });

  it("geblokkeerd item en alles eronder bestaan niet voor die koppeling", async () => {
    const c = await connect({ tenant_id: ids.t, app_user_id: ids.reader, client_id: COPILOT });
    expect(await call(c, "get_page", { id: ids.open })).toMatchObject({ isError: true, data: { error: "not_found" } });
    expect(await call(c, "get_page", { id: child })).toMatchObject({ isError: true });
    expect((await call(c, "search_knowledge", { query: "welkom" })).data).toEqual([]);
    expect(titles((await call(c, "list_knowledge", {})).data)).not.toContain("Handboek");
    expect((await call(c, "list_knowledge", { parent_id: ids.open })).data).toEqual([]);
    const r = (await call(c, "get_context", { question: "welkom nieuwe collega" })).data;
    expect(r.pages).toEqual([]);
    expect(r.guardrails).toEqual([]);
    expect(r.withheld).toBeGreaterThan(0);
    const [log] = await sql`select items, withheld from app.deliveries where tenant_id = ${ids.t} and client_id = ${COPILOT}
      and tool = 'get_context' order by id desc limit 1`;
    expect(log).toMatchObject({ items: [], withheld: r.withheld });
  });

  it("voorstel indienen op een geblokkeerd item kan niet", async () => {
    const c = await connect({ tenant_id: ids.t, app_user_id: ids.owner, client_id: COPILOT });
    expect(await call(c, "propose_change", { page_id: child, content: "# x" })).toMatchObject({ isError: true });
  });

  it("allowlist: niets tot het is toegestaan, dan ook alles eronder", async () => {
    const c = await connect({ tenant_id: ids.t, app_user_id: ids.reader, client_id: STRICT });
    expect(await call(c, "get_page", { id: child })).toMatchObject({ isError: true });
    expect((await call(c, "get_context", { question: "welkom nieuwe collega" })).data.pages).toEqual([]);
    await sql`insert into app.ai_exposure_rules (tenant_id, item_id, client_id, effect) values (${ids.t}, ${ids.open}, ${STRICT}, 'allow')`;
    expect((await call(c, "get_page", { id: child })).data.title).toBe("Welkomstproces");
    expect(titles((await call(c, "search_knowledge", { query: "welkom" })).data).sort()).toEqual(["Handboek", "Welkomstproces"]);
    expect(titles((await call(c, "list_knowledge", { parent_id: ids.open })).data)).toEqual(["Welkomstproces"]);
  });

  it("regels van een andere tenant gelden niet", async () => {
    const c = await connect({ tenant_id: ids.t2, app_user_id: ids.other, client_id: COPILOT });
    expect((await call(c, "get_guardrails", {})).data).toEqual([]);
  });

  it("beheer via /v1/ai-exposure: alleen access.manage, regel aan en weg, koppeling op allowlist", async () => {
    const as = async (u: string, t = ids.t) => `Bearer ${await token({ tenant_id: t, app_user_id: u })}`;
    const req = async (method: string, path: string, auth: string, body?: unknown) => app.request(path, { method,
      headers: { authorization: auth, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const admin = await as(ids.admin);
    expect((await req("GET", "/v1/ai-exposure", await as(ids.reader))).status).toBe(404);
    expect((await req("POST", "/v1/ai-exposure/rules", await as(ids.reader), { item_id: child, effect: "block" })).status).toBe(404);
    const made = await req("POST", "/v1/ai-exposure/rules", admin, { item_id: child, effect: "block", note: "test" });
    expect(made.status).toBe(201);
    expect((await req("POST", "/v1/ai-exposure/rules", admin, { item_id: child, effect: "block" })).status).toBe(409);
    const list = await (await req("GET", "/v1/ai-exposure", admin)).json();
    expect(list.rules.find((r: { item_id: string }) => r.item_id === cab)).toMatchObject({ title: "Legal", effect: "block" });
    expect(list.clients.map((x: { client_id: string }) => x.client_id)).toEqual(expect.arrayContaining([COPILOT, STRICT]));
    expect((await req("DELETE", `/v1/ai-exposure/rules/${(await made.json()).id}`, admin)).status).toBe(204);
    expect(await (await req("PUT", `/v1/ai-exposure/clients/${COPILOT}`, admin, { mode: "allowlist" })).json()).toMatchObject({ mode: "allowlist" });
    // Beheerder van een andere tenant ziet geen regels of koppelingen van deze tenant.
    expect(await (await req("GET", "/v1/ai-exposure", await as(ids.other, ids.t2))).json()).toEqual({ clients: [], rules: [] });
  });
});
