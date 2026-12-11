// get_context (guardrails eerst, dan relevante zichtbare pagina's) en het leveringslog (/v1/deliveries).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, teardown, token } from "./fixture.js";

const { mcp, termsOf } = await import("../src/mcp.js");
const { rankPages, stemOf } = await import("../src/context.js");
const { app } = await import("../src/app.js");
const { sql } = await import("../src/db.js");

let ids: Record<string, string> = {};
const CLIENT = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";

async function connect(claims: Record<string, unknown>) {
  const bearer = await token(claims);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("http://mcp.test/mcp"), {
    requestInit: { headers: { authorization: `Bearer ${bearer}` } },
    fetch: async (url, init) => mcp.request(new Request(url, init)),
  }));
  return client;
}
const call = async (c: Client, name: string, args: Record<string, unknown>) => {
  const r = await c.callTool({ name, arguments: args }) as { content: { text: string }[] };
  return JSON.parse(r.content[0].text);
};
const deliveries = async (t: string, u: string, qs = "") =>
  (await app.request(`/v1/deliveries${qs}`, { headers: { authorization: `Bearer ${await token({ tenant_id: t, app_user_id: u })}` } })).json();

beforeAll(async () => {
  ids = await setup();
  const [{ kast }] = await sql`select id as kast from gov_library.level_types where tenant_id = ${ids.t} and position = 2`;
  const [{ root }] = await sql`select id as root from app.departments where tenant_id = ${ids.t} and parent_id is null`;
  const add = async (title: string, text: string, extra: { node?: string } = {}) => {
    const node = extra.node ?? (await sql`insert into gov_library.nodes (tenant_id, level_type_id, title, owner_user_id, department_id)
      values (${ids.t}, ${kast}, ${title}, ${ids.owner}, ${root}) returning id`)[0].id;
    await sql`insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by)
      values (${ids.t}, ${node}, 1, 'published', ${sql.json({ format: "markdown", text })}, ${ids.owner})`;
    return node as string;
  };
  // Guardrail uit richtlijnen & bronnen (module ref_data), los van de kennisbank.
  const [{ cab }] = await sql`insert into ref_data.cabinets (tenant_id, name, category, owner_user_id)
    values (${ids.t}, 'HR', 'hr', ${ids.admin}) returning id as cab`;
  const [{ item }] = await sql`insert into ref_data.items (tenant_id, cabinet_id, title) values (${ids.t}, ${cab}, 'Gedragscode') returning id as item`;
  await sql`insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by)
    values (${ids.t}, ${item}, 1, 'published', ${sql.json({ format: "markdown", text: "Wees eerlijk en snel naar klanten." })}, ${ids.admin})`;
  ids.code = item as string;
  ids.proc = await add("Klachtenproces", "Reageer binnen twee werkdagen op een klacht.");
  await add("Directie", "Klacht over de directie: vertrouwelijk.", { node: ids.geheim });
  // Usertest punt 8: veelvoorkomende woorden (klant, retour) mogen een andere pagina niet boven de echte treffer zetten.
  await add("Retour aanmelden", "De klant meldt de retour aan. De klant vult het retourformulier in en de klant ontvangt een retourlabel.");
  await add("Terugbetaling verwerken", "Betaal het bedrag terug aan de klant zodra de retour binnen is.");
});
afterAll(async () => { await teardown(ids); });

describe("ranking (zonder database)", () => {
  const page = (title: string, text: string, path: string[] = [title]) => ({ title, path, content: { text } });
  it("lichte stam vangt vervoegingen", () => {
    expect(stemOf("terugbetaald")).toBe("terugbeta");
    expect("terugbetaling".includes(stemOf("terugbetaald"))).toBe(true);
    expect(stemOf("klant")).toBe("klant");
  });
  it("dekking van de vraag gaat boven herhaling van één woord", () => {
    const pages = [page("Retour aanmelden", "klant klant klant retour"), page("Terugbetaling verwerken", "klant retour terug")];
    expect(rankPages(pages, ["klant", "retour", "terugbeta"], 5).map((p) => p.title)).toEqual(["Terugbetaling verwerken", "Retour aanmelden"]);
  });
  it("kruimelpad telt mee: stap van het juiste proces wint", () => {
    const pages = [page("Controleren", "retour controleren", ["Inkoop", "Controleren"]),
      page("Controleren", "retour controleren", ["Terugbetaling", "Controleren"])];
    expect(rankPages(pages, ["retour", "terugbeta"], 5)[0].path?.[0]).toBe("Terugbetaling");
  });
  it("geen treffer valt weg, limiet geldt", () => {
    const pages = [page("A", "klant"), page("B", "niets"), page("C", "klant")];
    expect(rankPages(pages, ["klant"], 1).map((p) => p.title)).toEqual(["A"]);
  });
});

describe("get_context", () => {
  it("zoektermen zonder stopwoorden", () => {
    expect(termsOf("Hoe handelen we een klacht af?")).toEqual(["handelen", "klacht"]);
  });

  it("guardrails eerst, dan relevante zichtbare pagina's; afgeschermd niet", async () => {
    const c = await connect({ tenant_id: ids.t, app_user_id: ids.reader, client_id: CLIENT });
    const r = await call(c, "get_context", { question: "Hoe handelen we een klacht af?" });
    expect(r.guardrails.map((p: { title: string }) => p.title)).toEqual(["Gedragscode"]);
    expect(r.guardrails[0].text).toContain("eerlijk");
    expect(r.pages.map((p: { title: string }) => p.title)).toEqual(["Klachtenproces"]);
    expect(r.pages[0]).toMatchObject({ version: 1, path: ["Klachtenproces"], text: expect.stringContaining("twee werkdagen") });
  });

  it("ranking: titel en zeldzame termen winnen van veelvoorkomende woorden (usertest punt 8)", async () => {
    const c = await connect({ tenant_id: ids.t, app_user_id: ids.reader });
    const r = await call(c, "get_context", { question: "klant wil retour terugbetaald krijgen" });
    expect(r.pages[0].title).toBe("Terugbetaling verwerken");
  });

  it("niets passends: geen pagina's en een eerlijke melding", async () => {
    const c = await connect({ tenant_id: ids.t, app_user_id: ids.reader });
    const r = await call(c, "get_context", { question: "vakantiedagen opnemen" });
    expect(r.pages).toEqual([]);
    expect(r.note).toContain("verzin niets");
  });

  it("andere tenant krijgt niets", async () => {
    const c = await connect({ tenant_id: ids.t2, app_user_id: ids.other });
    const r = await call(c, "get_context", { question: "klacht gedragscode" });
    expect([...r.guardrails, ...r.pages]).toEqual([]);
  });
});

describe("get_context: procespositie", () => {
  const api = async (method: string, path: string, body?: unknown) => (await app.request(path, { method,
    headers: { authorization: `Bearer ${await token({ tenant_id: ids.t, app_user_id: ids.owner })}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) })).json();
  it("Taak levert positie, vorige/volgende, tegelijk, pas na en beslispunt als tekst; onzichtbare buren ontbreken", async () => {
    const proc = (await api("POST", "/v1/library/nodes", { parent_id: ids.open, title: "Retourproces" })).id;
    const t: Record<string, string> = {};
    for (const x of ["Registreren", "Beoordelen", "Fotografeerzaken", "Terugbetalen", "Geheimcheck"])
      t[x] = (await api("POST", "/v1/library/nodes", { parent_id: proc, title: x })).id;
    const [{ l1 }] = await sql`select id as l1 from app.org_levels where tenant_id = ${ids.t} and rank = 1`;
    await api("PATCH", `/v1/library/nodes/${t.Geheimcheck}`, { org_level_id: l1, visible_upward: false });
    await api("PATCH", `/v1/library/nodes/${t.Fotografeerzaken}/flow`, { after: t.Beoordelen, flow_parallel: true });
    await api("PATCH", `/v1/library/nodes/${t.Terugbetalen}/flow`, { after: t.Fotografeerzaken });
    await api("PATCH", `/v1/library/nodes/${t.Geheimcheck}/flow`, { after: t.Registreren });
    await api("PATCH", `/v1/library/nodes/${t.Beoordelen}/flow`, { flow_kind: "decision" });
    await api("POST", `/v1/library/nodes/${t.Beoordelen}/branches`, { label: "Akkoord" });
    await api("POST", `/v1/library/nodes/${t.Beoordelen}/branches`, { label: "Afgekeurd", kind: "end", end_label: "Geweigerd" });
    await api("POST", `/v1/library/nodes/${t.Terugbetalen}/dependencies`, { after_id: t.Registreren });
    for (const x of ["Beoordelen", "Terugbetalen", "Geheimcheck"]) {
      const [{ id: v }] = await sql`select ${t[x]}::uuid as id`;
      await sql`insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by)
        values (${ids.t}, ${v}, 1, 'published', ${sql.json({ format: "markdown", text: `retourzending ${x}` })}, ${ids.owner})`;
    }
    const lees = async (who: string) => (await call(await connect({ tenant_id: ids.t, app_user_id: ids[who] }), "get_context",
      { question: "retourzending beoordelen terugbetalen geheimcheck" })).pages as { title: string; process?: string }[];
    const pages = await lees("owner");
    const by = (t2: string) => pages.find((p) => p.title === t2)!.process!;
    expect(by("Beoordelen")).toContain('Taak 3 van 5 in proces "Retourproces"');
    expect(by("Beoordelen")).toContain("Daarvoor: Geheimcheck.");
    expect(by("Beoordelen")).toContain("Loopt tegelijk met: Fotografeerzaken.");
    expect(by("Beoordelen")).toContain("beslispunt");
    expect(by("Beoordelen")).toContain('"Afgekeurd": einde (Geweigerd)');
    expect(by("Terugbetalen")).toContain("Pas na: Registreren.");
    expect(by("Terugbetalen")).toContain("Daarvoor: Beoordelen, Fotografeerzaken.");
    expect(by("Terugbetalen")).toContain("laatste onderdeel");
    // Lezer (Werknemer) ziet Geheimcheck niet: nergens genoemd, telling zonder.
    const rl = await lees("reader");
    expect(rl.find((p) => p.title === "Geheimcheck")).toBeUndefined();
    const txt = rl.map((p) => p.process ?? "").join(" ");
    expect(txt).not.toContain("Geheimcheck");
    await sql`delete from app.deliveries where tenant_id = ${ids.t} and query like 'retourzending%'`;   // leveringslog-tests hieronder blijven schoon
  });
});

describe("Leveringslog", () => {
  it("lezer ziet eigen leveringen met AI-toepassing, vraag en titels", async () => {
    const r = await deliveries(ids.t, ids.reader);
    expect(r.scope).toBe("own");
    const ctx = r.items.find((i: { tool: string; query: string }) => i.tool === "get_context" && i.query?.includes("klacht"));
    expect(ctx.client).toBe("Onbekende AI-toepassing");   // lokaal geen auth.oauth_clients: id wel, naam niet
    expect(ctx.items.map((i: { title: string }) => i.title)).toEqual(["Gedragscode", "Klachtenproces"]);
    expect(r.items.every((i: { user_id: string }) => i.user_id === ids.reader)).toBe(true);
  });

  it("get_page wordt ook gelogd", async () => {
    const c = await connect({ tenant_id: ids.t, app_user_id: ids.reader });
    await call(c, "get_page", { id: ids.proc });
    const r = await deliveries(ids.t, ids.reader, "?client=app");
    expect(r.items[0]).toMatchObject({ tool: "get_page", client: "NordStyr-app", items: [{ id: ids.proc, version: 1 }] });
  });

  it("zonder audit.read geen leveringen van anderen; met audit.read wel; andere tenant niets", async () => {
    expect((await deliveries(ids.t, ids.owner)).items).toEqual([]);
    const all = await deliveries(ids.t, ids.admin);
    expect(all.scope).toBe("organization");
    expect(all.items.some((i: { user_id: string }) => i.user_id === ids.reader)).toBe(true);
    // Andere tenant ziet alleen zijn eigen (lege) vraag, niets van tenant t.
    expect((await deliveries(ids.t2, ids.other)).items.map((i: { user_id: string }) => i.user_id)).toEqual([ids.other]);
  });

  it("beheerder ziet geen titels van pagina's die hij zelf niet mag lezen", async () => {
    await sql`insert into app.deliveries (tenant_id, user_id, tool, items)
      values (${ids.t}, ${ids.owner}, 'get_page', ${sql.json([{ id: ids.geheim, version: 1 }])})`;
    const all = await deliveries(ids.t, ids.admin);
    const row = all.items.find((i: { user_id: string }) => i.user_id === ids.owner);
    expect(row.items[0].title).toBeNull();
  });
});

describe("Overzicht Deliver", () => {
  const ov = async (t: string, u: string) => (await app.request("/v1/overview/deliver", { headers: { authorization: `Bearer ${await token({ tenant_id: t, app_user_id: u })}` } })).json();
  it("telt per AI-toepassing, vragen zonder context en open voorstellen; alleen eigen rijen zonder audit.read", async () => {
    await sql`delete from app.deliveries where tenant_id = ${ids.t} and user_id = ${ids.owner}`;   // rest van eerdere tests
    await sql`insert into app.deliveries (tenant_id, user_id, tool, query, items) values
      (${ids.t}, ${ids.owner}, 'get_context', 'ovtest creditnota', '[]'),
      (${ids.t}, ${ids.owner}, 'get_context', 'ovtest creditnota', '[]'),
      (${ids.t}, ${ids.owner}, 'get_page', null, ${sql.json([{ id: ids.open, version: 1 }])})`;
    await sql`insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by)
      values (${ids.t}, ${ids.open}, 2, 'proposed', ${sql.json({ stappen: ["Nieuw"] })}, ${ids.owner})`;
    try {
      const r = await ov(ids.t, ids.owner);
      expect(r.scope).toBe("own");
      expect(r.total).toBe(3);
      expect(r.no_context.total).toBe(2);
      expect(r.no_context.items[0]).toMatchObject({ query: "ovtest creditnota", n: 2 });
      expect(r.top_pages).toEqual([{ id: ids.open, title: "Handboek", deliveries: 1 }]);
      expect(r.open_proposals).toEqual([{ id: ids.open, title: "Handboek", version: 2, deliveries: 1 }]);
      const rd = await ov(ids.t, ids.reader);                              // eigen leveringen only
      expect(rd.scope).toBe("own");
      expect(rd.no_context.items.some((i: { query: string }) => i.query === "ovtest creditnota")).toBe(false);
      expect(rd.open_proposals).toEqual([]);
      expect((await ov(ids.t, ids.admin)).total).toBeGreaterThanOrEqual(3); // audit.read: organisatie
      expect((await ov(ids.t2, ids.other)).no_context.items.some((i: { query: string }) => i.query === "ovtest creditnota")).toBe(false);   // andere tenant ziet niets
    } finally {
      await sql`delete from app.deliveries where tenant_id = ${ids.t} and (query = 'ovtest creditnota' or (tool = 'get_page' and query is null and user_id = ${ids.owner}))`;
      await sql`delete from gov_library.node_versions where tenant_id = ${ids.t} and node_id = ${ids.open} and version = 2`;
    }
  });
});

// Na het leveringslog: deze tests schrijven zelf leveringen, die de aannames hierboven niet mogen verstoren.
describe("Test de context (webapp)", () => {
  const ask = async (t: string, u: string, body: unknown) => app.request("/v1/context-test", { method: "POST",
    headers: { authorization: `Bearer ${await token({ tenant_id: t, app_user_id: u })}`, "content-type": "application/json" },
    body: JSON.stringify(body) });

  it("zelfde context als get_context, met rechten van de gebruiker, en gelogd als NordStyr-app", async () => {
    const res = await ask(ids.t, ids.reader, { question: "Hoe handelen we een klacht af?" });
    expect(res.status).toBe(200);
    const r = await res.json();
    expect(r.guardrails.map((p: { title: string }) => p.title)).toEqual(["Gedragscode"]);
    expect(r.pages.map((p: { title: string }) => p.title)).toEqual(["Klachtenproces"]);
    const log = await deliveries(ids.t, ids.reader, "?client=app");
    expect(log.items.some((i: { tool: string; query: string }) => i.tool === "get_context" && i.query?.includes("klacht"))).toBe(true);
  });

  it("voorbeeldvragen zijn echte goedgekeurde pagina's van de eigen tenant", async () => {
    const get = async (t: string, u: string) => (await app.request("/v1/context-test/suggestions",
      { headers: { authorization: `Bearer ${await token({ tenant_id: t, app_user_id: u })}` } })).json();
    const mine = (await get(ids.t, ids.reader)).items as string[];
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.length).toBeLessThanOrEqual(3);
    const r = await (await ask(ids.t, ids.reader, { question: mine[0] })).json();   // de chip levert direct die pagina
    expect(r.pages.map((p: { title: string }) => p.title)).toContain(mine[0]);
    for (const t of (await get(ids.t2, ids.other)).items as string[]) expect(mine).not.toContain(t);
  });

  it("andere tenant krijgt niets; ongeldige vraag = 400", async () => {
    const r = await (await ask(ids.t2, ids.other, { question: "klacht gedragscode" })).json();
    expect([...r.guardrails, ...r.pages]).toEqual([]);
    expect((await ask(ids.t, ids.reader, { question: "" })).status).toBe(400);
  });
});
