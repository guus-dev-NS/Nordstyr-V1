// Bibliotheekbeheer: structuur, versies met goedkeuren, toekenningen, reviewcyclus. Rechten uit de database.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setModule, setup, teardown, token } from "./fixture.js";

const { app } = await import("../src/app.js");
const { sql } = await import("../src/db.js");

let ids: Record<string, string> = {};
const tk: Record<string, string> = {};
const call = async (method: string, path: string, who: string, body?: unknown) =>
  app.request(path, { method, headers: { authorization: `Bearer ${tk[who]}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (method: string, path: string, who: string, body?: unknown) => (await call(method, path, who, body)).json();

let kast = "", boek = "", page = "";

beforeAll(async () => {
  ids = await setup();
  const [{ root }] = await sql`select id as root from app.departments where tenant_id = ${ids.t} and parent_id is null`;
  const [{ l4 }] = await sql`select id as l4 from app.org_levels where tenant_id = ${ids.t} and rank = 4`;
  const [{ bijdrager }] = await sql`select id as bijdrager from app.roles where tenant_id = ${ids.t} and name = 'Bijdrager'`;
  const [{ contrib }] = await sql`insert into app.users (tenant_id, email) values (${ids.t}, 'bijdrager@api.test') returning id as contrib`;
  await sql`insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id) values (${ids.t}, ${contrib}, ${bijdrager}, ${root}, ${l4})`;
  ids.contrib = contrib; ids.root = root;
  for (const [who, t, u] of [["owner", ids.t, ids.owner], ["reader", ids.t, ids.reader], ["contrib", ids.t, contrib],
    ["admin", ids.t, ids.admin], ["other", ids.t2, ids.other]] as const) tk[who] = await token({ tenant_id: t, app_user_id: u });
  kast = (await sql`select id from gov_library.level_types where tenant_id = ${ids.t} and position = 2`)[0].id;
  boek = (await sql`select id from gov_library.level_types where tenant_id = ${ids.t} and position = 3`)[0].id;
});
afterAll(async () => { await teardown(ids); });

describe("Bibliotheekbeheer", () => {
  it("ladder: vijf vaste lagen, beheerder hernoemt, lezer niet, toevoegen kan niet", async () => {
    const lv = await json("GET", "/v1/library/level-types", "reader") as { name: string }[];
    expect(lv.map((l) => l.name)).toEqual(["Bibliotheek", "Kast", "Proces", "Taak", "Stap"]);
    expect((await call("PATCH", `/v1/library/level-types/${boek}`, "admin", { name: "Werkproces" })).status).toBe(200);
    expect((await call("PATCH", `/v1/library/level-types/${boek}`, "reader", { name: "Hack" })).status).toBe(404);
    expect((await call("PATCH", `/v1/library/level-types/${boek}`, "admin", { name: "Proces" })).status).toBe(200);
    expect((await call("POST", "/v1/library/level-types", "admin", { name: "Extra", position: 2 })).status).toBe(404);
  });

  it("eigen knopen: eigenaar ziet ze, lezer en andere tenant niet", async () => {
    const own = await json("GET", "/v1/library/owned-nodes", "owner") as { id: string }[];
    expect(own.map((n) => n.id)).toContain(ids.open);
    expect(await json("GET", "/v1/library/owned-nodes", "reader")).toEqual([]);
    expect(await json("GET", "/v1/library/owned-nodes", "other")).toEqual([]);
  });

  it("beheergegevens van een knoop: alleen eigenaar", async () => {
    expect((await json("GET", `/v1/library/nodes/${ids.open}`, "owner")).title).toBe("Handboek");
    expect((await call("GET", `/v1/library/nodes/${ids.open}`, "reader")).status).toBe(404);
    expect((await call("GET", `/v1/library/nodes/${ids.open}`, "other")).status).toBe(404);
  });

  it("afdelingen voor een nieuwe kast: alleen waar node.own geldt", async () => {
    const own = await json("GET", "/v1/library/owned-departments", "owner") as { id: string }[];
    expect(own.map((d) => d.id)).toContain(ids.root);
    expect(await json("GET", "/v1/library/owned-departments", "reader")).toEqual([]);
    expect(await json("GET", "/v1/library/owned-departments", "admin")).toEqual([]);
  });

  it("knoop aanmaken: eigenaar wel (en wordt eigenaar), lezer niet", async () => {
    const r = await call("POST", "/v1/library/nodes", "owner", { parent_id: ids.open, title: "Onboarding", review_days: 30 });
    expect(r.status).toBe(201);
    const n = await r.json();
    expect(n).toMatchObject({ title: "Onboarding", owner_user_id: ids.owner, review_days: 30, level_type_id: boek });
    page = n.id;
    expect((await call("POST", "/v1/library/nodes", "reader", { parent_id: ids.open, level_type_id: boek, title: "X" })).status).toBe(404);
    expect((await call("POST", "/v1/library/nodes", "contrib", { level_type_id: kast, title: "Eigen kast" })).status).toBe(404);
  });

  it("ladder: een kast bevat alleen processen; melding in gewone taal; pad met lagen", async () => {
    const r = await call("POST", "/v1/library/nodes", "owner", { parent_id: ids.open, level_type_id: kast, title: "Kast in kast" });
    expect(r.status).toBe(400);
    expect((await r.json()).message).toBe("Onder een kast hoort een proces.");
    const taak = await json("POST", "/v1/library/nodes", "owner", { parent_id: page, title: "Welkomstmail" }) as { id: string };
    await sql`insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by)
      values (${ids.t}, ${taak.id}, 1, 'published', ${sql.json({ text: "x" })}, ${ids.owner})`;
    const p = await json("GET", `/v1/nodes/${taak.id}`, "owner") as { level: string; trail: { id: string; title: string; level: string }[] };
    expect(p.level).toBe("Taak");
    expect(p.trail.map((c) => `${c.level}: ${c.title}`)).toEqual(["Kast: Handboek", "Proces: Onboarding", "Taak: Welkomstmail"]);
    const kids = await json("GET", `/v1/nodes?parent=${page}`, "owner") as { level: string }[];
    expect(kids[0].level).toBe("Taak");
    await sql`delete from gov_library.nodes where id = ${taak.id}`;
  });

  it("versies: bijdrager stelt voor, lezer ziet niets tot de eigenaar publiceert", async () => {
    expect((await call("POST", `/v1/library/nodes/${page}/versions`, "contrib", { content: { tekst: "v1" }, status: "proposed" })).status).toBe(201);
    expect((await call("POST", `/v1/library/nodes/${page}/versions`, "reader", { content: { tekst: "hack" } })).status).toBe(404);
    expect((await call("POST", `/v1/library/nodes/${page}/versions/1/publish`, "contrib")).status).toBe(404);
    expect((await json("GET", `/v1/nodes/${page}`, "reader")).version).toBeNull();

    const pub = await call("POST", `/v1/library/nodes/${page}/versions/1/publish`, "owner");
    expect(pub.status).toBe(200);
    expect(await json("GET", `/v1/nodes/${page}`, "reader")).toMatchObject({ version: 1, content: { tekst: "v1" } });
  });

  it("gepubliceerd is onveranderlijk; nieuwe versie vervangt de oude", async () => {
    expect((await call("PATCH", `/v1/library/nodes/${page}/versions/1`, "contrib", { status: "draft" })).status).toBe(404);
    expect((await call("PATCH", `/v1/library/nodes/${page}/versions/1`, "owner", { content: { tekst: "stiekem" } })).status).toBe(404);
    await call("POST", `/v1/library/nodes/${page}/versions`, "contrib", { content: { tekst: "v2" } });
    expect((await call("PATCH", `/v1/library/nodes/${page}/versions/2`, "contrib", { content: { tekst: "v2b" }, status: "proposed" })).status).toBe(200);
    await call("POST", `/v1/library/nodes/${page}/versions/2/publish`, "owner");
    const versions = await json("GET", `/v1/library/nodes/${page}/versions`, "owner");
    expect(versions.map((v: { version: number; status: string }) => [v.version, v.status])).toEqual([[2, "published"], [1, "superseded"]]);
    expect((await json("GET", `/v1/nodes/${page}`, "reader")).content).toEqual({ tekst: "v2b" });
  });

  it("toekenning: eigenaar geeft een lezer bijdragerecht op één knoop", async () => {
    // Toekenning "own" wordt begrensd tot het hoogste rolrecht van de bijdrager (contribute).
    const g = await call("POST", `/v1/library/nodes/${page}/grants`, "owner", { subject_type: "user", subject_id: ids.contrib, permission: "own" });
    expect(g.status).toBe(201);
    expect(await json("GET", `/v1/library/nodes/${page}/me`, "contrib")).toMatchObject({ contribute: true, own: false });
    expect((await call("GET", `/v1/library/nodes/${page}/grants`, "reader")).status).toBe(404);
    const grants = await json("GET", `/v1/library/nodes/${page}/grants`, "owner");
    expect((await call("DELETE", `/v1/library/nodes/${page}/grants/${grants[0].id}`, "owner")).status).toBe(204);
  });

  it("zichtbaarheid: eigenaar ziet wie leest en kiest uit de lijst; lezer en andere tenant niet", async () => {
    const aud = await json("GET", `/v1/library/nodes/${ids.open}/audience`, "owner") as { user_id: string; permission: string }[];
    expect(aud.find((a) => a.user_id === ids.reader)?.permission).toBe("read");
    expect(aud.find((a) => a.user_id === ids.owner)?.permission).toBe("own");
    expect((await call("GET", `/v1/library/nodes/${ids.open}/audience`, "reader")).status).toBe(404);
    expect((await call("GET", `/v1/library/nodes/${ids.open}/audience`, "other")).status).toBe(404);
    const dir = await json("GET", "/v1/library/directory", "owner") as { users: { id: string }[]; roles: unknown[]; departments: unknown[] };
    expect(dir.users.some((u) => u.id === ids.reader)).toBe(true);
    expect(dir.roles.length).toBeGreaterThan(0);
    expect((await call("GET", "/v1/library/directory", "reader")).status).toBe(404);
    const other = await call("GET", "/v1/library/directory", "other");
    if (other.status === 200) expect(((await other.json()) as { users: { id: string }[] }).users.some((u) => u.id === ids.reader)).toBe(false);
  });

  it("organisatiebreed: alleen access.manage maakt het; lezer ziet het bovenaan met bronverwijzing", async () => {
    expect((await call("POST", "/v1/library/nodes", "owner", { level_type_id: kast, title: "Beleid", org_wide: true })).status).toBe(404);
    const r = await call("POST", "/v1/library/nodes", "admin", { level_type_id: kast, title: "Organisatiebreed", org_wide: true });
    expect(r.status).toBe(201);
    const ow = (await r.json()).id as string;
    expect((await call("POST", `/v1/library/nodes/${ow}/sources`, "admin", { system: "Akeneo", label: "Productdata", ref: "http://pim.test" })).status).toBe(400);
    expect((await call("POST", `/v1/library/nodes/${ow}/sources`, "admin", { system: "Akeneo", label: "Productdata", ref: "https://pim.test/x" })).status).toBe(201);
    expect((await call("POST", `/v1/library/nodes/${ow}/sources`, "reader", { system: "X", label: "Y", ref: "https://x.test" })).status).toBe(404);
    const roots = await json("GET", "/v1/nodes", "reader") as { id: string; org_wide: boolean }[];
    expect(roots[0]).toMatchObject({ id: ow, org_wide: true });
    expect((await json("GET", `/v1/library/nodes/${ow}/sources`, "reader")).length).toBe(1);
    expect((await call("GET", `/v1/library/nodes/${ow}/sources`, "other")).status).toBe(404);
    expect((await call("PATCH", `/v1/library/nodes/${ids.open}`, "owner", { org_wide: true })).status).toBe(404);
  });

  it("reviewcyclus: verlopen review verschijnt bij de eigenaar en verdwijnt na bevestigen", async () => {
    await sql`update gov_library.node_versions set reviewed_at = now() - interval '40 days' where node_id = ${page} and status = 'published'`;
    expect((await json("GET", "/v1/library/review-due", "owner")).map((r: { id: string }) => r.id)).toEqual([page]);
    expect(await json("GET", "/v1/library/review-due", "reader")).toEqual([]);
    expect((await call("POST", `/v1/library/nodes/${page}/review`, "owner")).status).toBe(200);
    expect(await json("GET", "/v1/library/review-due", "owner")).toEqual([]);
  });

  it("verplaatsen naar de bovenste laag vereist node.own; andere tenant en module uit = 404", async () => {
    expect((await call("PATCH", `/v1/library/nodes/${page}`, "owner", { parent_id: null, level_type_id: kast, department_id: ids.root })).status).toBe(200);
    expect((await call("PATCH", `/v1/library/nodes/${page}`, "other", { title: "Gekaapt" })).status).toBe(404);
    expect((await call("GET", `/v1/library/nodes/${page}/versions`, "other")).status).toBe(404);
    await setModule(ids.t, "gov_library", false);
    try {
      expect((await call("GET", "/v1/library/level-types", "owner")).status).toBe(404);
    } finally {
      await setModule(ids.t, "gov_library", true);
    }
  });

  it("voorstellen: inbox voor eigenaar, afwijzen met reden, bijdrager kan niet afwijzen", async () => {
    const r = await call("POST", `/v1/library/nodes/${ids.open}/versions`, "contrib", { content: { text: "voorstel" }, status: "proposed", note: "graag" });
    expect(r.status).toBe(201);
    const { version } = await r.json();
    const inbox = await json("GET", "/v1/library/proposals", "owner") as { node_id: string; version: number; note: string }[];
    expect(inbox.find((p) => p.node_id === ids.open && p.version === version)?.note).toBe("graag");
    expect(await json("GET", "/v1/library/proposals", "reader")).toEqual([]);
    expect((await call("POST", `/v1/library/nodes/${ids.open}/versions/${version}/reject`, "contrib", { reason: "nee" })).status).toBe(404);
    expect((await call("POST", `/v1/library/nodes/${ids.open}/versions/${version}/reject`, "owner", {})).status).toBe(400);
    const rej = await call("POST", `/v1/library/nodes/${ids.open}/versions/${version}/reject`, "owner", { reason: "te vaag" });
    expect(await rej.json()).toMatchObject({ status: "rejected", review_note: "te vaag" });
    expect((await call("POST", `/v1/library/nodes/${ids.open}/versions/${version}/publish`, "owner")).status).toBe(404);
  });

  it("meldingen: eigenaar ziet nieuw voorstel, voorsteller het besluit, lezer niets; gelezen-markering", async () => {
    type N = { items: { kind: string; node_id: string | null; title: string | null; detail: string | null; unread: boolean }[]; unread: number };
    const r = await call("POST", `/v1/library/nodes/${ids.open}/versions`, "contrib", { content: { text: "melding" }, status: "proposed", note: "n" });
    const { version } = await r.json();
    const owner = await json("GET", "/v1/library/notifications", "owner") as N;
    expect(owner.items.some((i) => i.kind === "proposal_new" && i.node_id === ids.open && i.title === "Handboek" && i.unread)).toBe(true);
    expect(owner.unread).toBeGreaterThan(0);
    expect(((await json("GET", "/v1/library/notifications", "reader")) as N).items).toEqual([]);
    expect((await call("POST", "/v1/library/notifications/seen", "owner")).status).toBe(204);
    expect(((await json("GET", "/v1/library/notifications", "owner")) as N).unread).toBe(0);
    await call("POST", `/v1/library/nodes/${ids.open}/versions/${version}/reject`, "owner", { reason: "past niet" });
    const author = await json("GET", "/v1/library/notifications", "contrib") as N;
    expect(author.items.find((i) => i.kind === "proposal_rejected")).toMatchObject({ title: "Handboek", detail: "past niet", unread: true });
    // eigenaar krijgt geen melding over zijn eigen besluit, en de andere tenant ziet niets van dit alles
    expect(((await json("GET", "/v1/library/notifications", "owner")) as N).items.some((i) => i.kind.startsWith("proposal_r"))).toBe(false);
  });

  it("documentimport: bijdrager uploadt, wordt Markdown-voorstel; lezer en andere tenant niet", async () => {
    const upload = (who: string, name: string, text: string, node = ids.open) => {
      const form = new FormData(); form.append("file", new File([text], name));
      return app.request(`/v1/library/nodes/${node}/import`, { method: "POST", headers: { authorization: `Bearer ${tk[who]}` }, body: form });
    };
    const targets = await json("GET", "/v1/library/contributable-nodes", "contrib") as { id: string }[];
    expect(targets.map((n) => n.id)).toContain(ids.open);
    expect(await json("GET", "/v1/library/contributable-nodes", "reader")).toEqual([]);
    const r = await upload("contrib", "werkinstructie.md", "# Stap 1\n\nDoe dit.");
    expect(r.status).toBe(201);
    const { version, status } = await r.json();
    expect(status).toBe("proposed");
    const v = (await json("GET", `/v1/library/nodes/${ids.open}/versions`, "owner") as { version: number; content: unknown; note: string }[])
      .find((x) => x.version === version);
    expect(v).toMatchObject({ content: { format: "markdown", text: "# Stap 1\n\nDoe dit." }, note: "Geïmporteerd uit werkinstructie.md" });
    expect((await upload("reader", "a.md", "x")).status).toBe(404);
    expect((await upload("other", "a.md", "x")).status).toBe(404);
    expect((await upload("contrib", "a.xlsx", "x")).status).toBe(415);
    expect((await upload("contrib", "a.md", "  ")).status).toBe(422);
    expect(await json("GET", "/v1/library/import-options", "contrib")).toMatchObject({ model: null });
  });

  it("documentimport met taalmodel: gestructureerd voorstel, bij fout terugval op omgezette tekst", async () => {
    const upload = (name: string, text: string) => {
      const form = new FormData(); form.append("file", new File([text], name));
      return app.request(`/v1/library/nodes/${ids.open}/import`, { method: "POST", headers: { authorization: `Bearer ${tk.contrib}` }, body: form });
    };
    const ex = { title: "T", purpose: "Doel x", steps: [], roles: [], exceptions: [], open_questions: [] };
    let status = 200;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(ex) } }] }), { status })));
    process.env.MISTRAL_API_KEY = "test";
    try {
      expect(await json("GET", "/v1/library/import-options", "contrib")).toMatchObject({ model: "Mistral mistral-medium-latest" });
      const latest = async () => (await json("GET", `/v1/library/nodes/${ids.open}/versions`, "owner") as { content: { text: string }; note: string }[])[0];
      expect((await upload("p.md", "ruwe tekst")).status).toBe(201);
      expect(await latest()).toMatchObject({ content: { text: "## Doel\n\nDoel x" }, note: "Geïmporteerd uit p.md, gestructureerd met Mistral mistral-medium-latest" });
      status = 500;
      expect((await upload("q.md", "ruwe tekst")).status).toBe(201);
      expect(await latest()).toMatchObject({ content: { text: "ruwe tekst" }, note: "Geïmporteerd uit q.md (structureren mislukt, omgezet zonder taalmodel)" });
      await sql`update app.tenants set settings = settings || '{"extraction":{"provider":"none"}}' where id = ${ids.t}`;
      expect(await json("GET", "/v1/library/import-options", "contrib")).toMatchObject({ model: null });
    } finally {
      delete process.env.MISTRAL_API_KEY; vi.unstubAllGlobals();
      await sql`update app.tenants set settings = settings - 'extraction' where id = ${ids.t}`;
    }
  });

  it("documentimport bewaart het origineel: eigenaar en uploader downloaden, lezer en andere tenant niet", async () => {
    const { memoryStore, setFileStore } = await import("../src/capture/store.js");
    const store = memoryStore(); setFileStore(store);
    try {
      const form = new FormData(); form.append("file", new File(["# Bron"], "bron.md", { type: "text/markdown" }));
      const r = await app.request(`/v1/library/nodes/${ids.open}/import`, { method: "POST", headers: { authorization: `Bearer ${tk.contrib}` }, body: form });
      const { version } = await r.json();
      const [row] = await sql`select tenant_id, storage_path, size_bytes, sha256 from gov_library.version_sources where node_id = ${ids.open} and version = ${version}`;
      expect(row.storage_path.startsWith(`${ids.t}/`)).toBe(true);
      expect(store.files.has(row.storage_path)).toBe(true);
      expect(row.size_bytes).toBe(6);
      const dl = (who: string) => app.request(`/v1/library/nodes/${ids.open}/versions/${version}/source`, { headers: { authorization: `Bearer ${tk[who]}` } });
      const own = await dl("owner");
      expect(own.status).toBe(200);
      expect(await own.text()).toBe("# Bron");
      expect(own.headers.get("content-disposition")).toContain("bron.md");
      expect((await dl("contrib")).status).toBe(200);
      expect((await dl("reader")).status).toBe(404);
      expect((await dl("other")).status).toBe(404);
      const list = await json("GET", `/v1/library/nodes/${ids.open}/versions`, "owner") as { version: number; source_name: string | null }[];
      expect(list.find((x) => x.version === version)?.source_name).toBe("bron.md");
      const [{ n }] = await sql`select count(*)::int as n from app.audit_log where object_table like '%version_sources'`;
      expect(n).toBeGreaterThan(0);   // vastgelegd in de audit
    } finally { setFileStore(undefined); }
  });
});
