// MCP-server via de officiële client: tools zien alleen wat de gebruiker mag zien.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setModule, setup, teardown, token } from "./fixture.js";

const { mcp } = await import("../src/mcp.js");
const { sql } = await import("../src/db.js");

let ids: Record<string, string> = {};
beforeAll(async () => { ids = await setup(); });
afterAll(async () => { await teardown(ids); });

async function connect(bearer: string) {
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("http://mcp.test/mcp"), {
    requestInit: { headers: { authorization: `Bearer ${bearer}` } },
    fetch: async (url, init) => mcp.request(new Request(url, init)),
  }));
  return client;
}
const call = async (c: Client, name: string, args: Record<string, unknown>) => {
  const r = await c.callTool({ name, arguments: args }) as { content: { text: string }[]; isError?: boolean };
  return { data: JSON.parse(r.content[0].text), isError: r.isError };
};

describe("MCP", () => {
  it("weigert zonder token en wijst naar de metadata", async () => {
    const res = await mcp.request("/mcp", { method: "POST" });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("resource_metadata=");
    expect((await mcp.request("/.well-known/oauth-protected-resource")).status).toBe(200);
    expect((await mcp.request("/.well-known/oauth-protected-resource/mcp")).status).toBe(200);
  });

  it("biedt lezende tools plus voorstellen (nooit publiceren)", async () => {
    const c = await connect(await token({ tenant_id: ids.t, app_user_id: ids.reader }));
    expect((await c.listTools()).tools.map((t) => t.name).sort()).toEqual(["get_context", "get_guardrails", "get_page", "list_knowledge", "list_library", "propose_change", "search_knowledge", "search_library"]);
  });

  it("list_library toont zichtbare structuur, onzichtbaar niet", async () => {
    const c = await connect(await token({ tenant_id: ids.t, app_user_id: ids.reader }));
    const titles = (await call(c, "list_library", {})).data.map((r: { title: string }) => r.title);
    expect(titles).toContain("Handboek");
    expect(titles).not.toContain("Directie");
  });

  it("propose_change: lezer mag niet, eigenaar dient voorstel in dat niet gepubliceerd wordt", async () => {
    const reader = await connect(await token({ tenant_id: ids.t, app_user_id: ids.reader }));
    expect(await call(reader, "propose_change", { page_id: ids.open, content: "# x" })).toMatchObject({ isError: true });
    const owner = await connect(await token({ tenant_id: ids.t, app_user_id: ids.owner }));
    const r = await call(owner, "propose_change", { page_id: ids.open, content: "# Nieuw", summary: "via AI" });
    expect(r.data).toMatchObject({ status: "proposed" });
    expect((await call(owner, "get_page", { id: ids.open })).data.version).toBe(1);
  });

  it("get_page levert zichtbare pagina met pad, onzichtbaar = not_found", async () => {
    const c = await connect(await token({ tenant_id: ids.t, app_user_id: ids.reader }));
    expect((await call(c, "get_page", { id: ids.open })).data).toMatchObject({ title: "Handboek", path: ["Handboek"] });
    const hidden = await call(c, "get_page", { id: ids.geheim });
    expect(hidden).toMatchObject({ isError: true, data: { error: "not_found" } });
  });

  it("search_knowledge en list_knowledge zijn aliassen van de oude namen", async () => {
    const c = await connect(await token({ tenant_id: ids.t, app_user_id: ids.reader }));
    expect((await call(c, "list_knowledge", {})).data).toEqual((await call(c, "list_library", {})).data);
    expect((await call(c, "search_knowledge", { query: "welkom" })).data).toEqual((await call(c, "search_library", { query: "welkom" })).data);
  });

  it("search_library vindt alleen zichtbare, gepubliceerde pagina's", async () => {
    const c = await connect(await token({ tenant_id: ids.t, app_user_id: ids.reader }));
    expect((await call(c, "search_library", { query: "welkom" })).data.map((r: { title: string }) => r.title)).toEqual(["Handboek"]);
    expect((await call(c, "search_library", { query: "Directie" })).data).toEqual([]);
  });

  it("get_guardrails: richtlijnen & bronnen met bronnen voor elke lezer, niet voor andere tenant", async () => {
    const [{ cab }] = await sql`insert into ref_data.cabinets (tenant_id, name, category, owner_user_id)
      values (${ids.t}, 'Merk', 'brand', ${ids.admin}) returning id as cab`;
    const [{ ow }] = await sql`insert into ref_data.items (tenant_id, cabinet_id, title)
      values (${ids.t}, ${cab}, 'Merk en tone of voice') returning id as ow`;
    await sql`insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
      values (${ids.t}, ${ow}, 1, 'published', ${sql.json({ format: "markdown", text: "Altijd je, nooit u." })}, ${ids.admin})`;
    await sql`insert into ref_data.sources (tenant_id, item_id, adapter, system, label, ref, created_by)
      values (${ids.t}, ${ow}, 'link', 'Brandbank', 'Logo-richtlijnen', 'https://example.test/logo', ${ids.admin})`;
    const c = await connect(await token({ tenant_id: ids.t, app_user_id: ids.reader }));
    const g = (await call(c, "get_guardrails", {})).data as { title: string; sources: { system: string }[] }[];
    expect(g.map((p) => p.title)).toEqual(["Merk en tone of voice"]);
    expect(g[0].sources[0].system).toBe("Brandbank");
    expect(g[0]).toMatchObject({ path: ["Merk", "Merk en tone of voice"], version: 1 });
    expect((await call(c, "get_page", { id: ow })).data).toMatchObject({ title: "Merk en tone of voice", version: 1 });
    expect((await call(c, "list_library", {})).data.some((p: { title: string }) => p.title === "Merk en tone of voice")).toBe(false);
    const o = await connect(await token({ tenant_id: ids.t2, app_user_id: ids.other }));
    expect((await call(o, "get_guardrails", {})).data).toEqual([]);
  });

  it("documenten bij richtlijnen & bronnen: passage in get_context, tekst via get_page, gelogd; andere tenant niets", async () => {
    const [{ cab }] = await sql`insert into ref_data.cabinets (tenant_id, name, category, owner_user_id)
      values (${ids.t}, 'HR', 'hr', ${ids.admin}) returning id as cab`;
    const [{ it: item }] = await sql`insert into ref_data.items (tenant_id, cabinet_id, title)
      values (${ids.t}, ${cab}, 'Verlof') returning id as it`;
    const [{ d }] = await sql`insert into ref_data.documents (tenant_id, item_id, file_name, size_bytes, sha256, storage_path, created_by)
      values (${ids.t}, ${item}, 'cao.pdf', 1, ${"a".repeat(64)}, ${ids.t + "/cao"}, ${ids.admin}) returning id as d`;
    const filler = "Algemene bepalingen over werktijden. ".repeat(60);
    await sql`insert into ref_data.document_texts (tenant_id, document_id, status, text)
      values (${ids.t}, ${d}, 'ok', ${filler + "\n\nArtikel 12: werknemers hebben recht op 25 vakantiedagen per jaar.\n\n" + filler})`;
    const c = await connect(await token({ tenant_id: ids.t, app_user_id: ids.reader }));
    const r = (await call(c, "get_context", { question: "Hoeveel vakantiedagen krijg ik?" })).data;
    expect(r.documents).toHaveLength(1);
    expect(r.documents[0]).toMatchObject({ id: d, item_id: item, file_name: "cao.pdf", version: null, path: ["HR", "Verlof", "cao.pdf"] });
    expect(r.documents[0].text).toContain("25 vakantiedagen");
    expect(r.documents[0].text.length).toBeLessThan(2000);
    const g = (await call(c, "get_guardrails", {})).data as { title: string; documents: { id: string }[] }[];
    expect(g.find((p) => p.title === "Verlof")?.documents).toEqual([{ id: d, file_name: "cao.pdf" }]);
    const page = (await call(c, "get_page", { id: d })).data;
    expect(page).toMatchObject({ id: d, title: "cao.pdf", version: null });
    expect(page.content.text).toContain("Artikel 12");
    const [log] = await sql`select items from app.deliveries where tool = 'get_context' and tenant_id = ${ids.t} order by id desc limit 1`;
    expect(log.items).toContainEqual({ id: d, version: null });
    const o = await connect(await token({ tenant_id: ids.t2, app_user_id: ids.other }));
    expect((await call(o, "get_context", { question: "Hoeveel vakantiedagen krijg ik?" })).data.documents).toEqual([]);
    expect((await call(o, "get_page", { id: d })).isError).toBe(true);
  });

  it("gebruiker van andere tenant ziet niets", async () => {
    const c = await connect(await token({ tenant_id: ids.t2, app_user_id: ids.other }));
    expect((await call(c, "search_library", { query: "Handboek" })).data).toEqual([]);
  });

  it("connector uit voor de tenant = MCP bestaat niet (404)", async () => {
    const tk = await token({ tenant_id: ids.t, app_user_id: ids.reader });
    await setModule(ids.t, "connector_mcp", false);
    try {
      const res = await mcp.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${tk}` } });
      expect(res.status).toBe(404);
    } finally {
      await setModule(ids.t, "connector_mcp", true);
    }
  });
});
