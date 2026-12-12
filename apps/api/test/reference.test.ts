// Richtlijnen & bronnen (/v1/reference): kasten alleen access.manage, eigenaar publiceert, iedereen leest en stelt voor,
// andere tenant en uitgeschakelde module = 404.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setModule, setup, teardown, token } from "./fixture.js";
import { memoryStore, setFileStore } from "../src/capture/store.js";
import { strToU8, zipSync } from "fflate";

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
afterAll(async () => { setFileStore(undefined); await teardown(ids); });
const store = memoryStore();
setFileStore(store);
const upload = (item: string, who: string, name: string, bytes: string | Uint8Array = "inhoud") => {
  const form = new FormData();
  form.append("file", new File([bytes as BlobPart], name));
  return app.request(`/v1/reference/items/${item}/documents`, { method: "POST", headers: { authorization: `Bearer ${tk[who]}` }, body: form });
};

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

  it("documenten: eigenaar uploadt en verwijdert, lezer downloadt, andere tenant niets", async () => {
    expect((await upload(item, "reader", "verlof.pdf")).status).toBe(404);
    expect((await upload(item, "owner", "script.html")).status).toBe(415);
    const r = await upload(item, "owner", "verlof.xlsx", "cijfers");
    expect(r.status).toBe(201);
    const doc = await r.json();
    expect(doc).toMatchObject({ file_name: "verlof.xlsx", size_bytes: 7 });
    expect(store.files.size).toBe(1);
    const seen = await json("GET", `/v1/reference/items/${item}`, "reader");
    expect(seen.documents.map((d: { file_name: string }) => d.file_name)).toEqual(["verlof.xlsx"]);
    const dl = await call("GET", `/v1/reference/items/${item}/documents/${doc.id}`, "reader");
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-disposition")).toContain("attachment");
    expect(await dl.text()).toBe("cijfers");
    expect((await call("GET", `/v1/reference/items/${item}/documents/${doc.id}`, "other")).status).toBe(404);
    expect((await call("DELETE", `/v1/reference/items/${item}/documents/${doc.id}`, "reader")).status).toBe(404);
    expect((await call("DELETE", `/v1/reference/items/${item}/documents/${doc.id}`, "owner")).status).toBe(204);
    expect(store.files.size).toBe(0);
    expect((await upload(item, "owner", "beleid.md")).status).toBe(201);
  });

  it("documenttekst: bij upload gelezen voor AI, eigenaar leest opnieuw, lezer niet", async () => {
    const md = await (await upload(item, "owner", "verlofbeleid.md", "# Verlof\n\nWerknemers krijgen 25 vakantiedagen.")).json();
    expect(md.text_status).toBe("ok");
    const xlsx = zipSync({
      "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="Dagen" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      "xl/sharedStrings.xml": strToU8("<sst><si><t>Dienstjaren</t></si><si><t>Extra dagen</t></si></sst>"),
      "xl/worksheets/sheet1.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
        '<row r="2"><c r="A2"><v>10</v></c><c r="B2"><v>2</v></c></row></sheetData></worksheet>'),
    });
    const x = await (await upload(item, "owner", "staffel.xlsx", xlsx)).json();
    expect(x.text_status).toBe("ok");
    const png = await (await upload(item, "owner", "logo.png", "png")).json();
    expect(png.text_status).toBe("unsupported");
    const seen = await json("GET", `/v1/reference/items/${item}`, "reader");
    expect(Object.fromEntries(seen.documents.map((d: { file_name: string; text_status: string }) => [d.file_name, d.text_status])))
      .toMatchObject({ "verlofbeleid.md": "ok", "staffel.xlsx": "ok", "logo.png": "unsupported" });
    expect((await call("POST", `/v1/reference/items/${item}/documents/${x.id}/text`, "reader")).status).toBe(404);
    expect((await call("POST", `/v1/reference/items/${item}/documents/${x.id}/text`, "other")).status).toBe(404);
    expect(await json("POST", `/v1/reference/items/${item}/documents/${x.id}/text`, "owner"))
      .toMatchObject({ id: x.id, text_status: "ok", truncated: false });
  });

  it("architectuur: systeem en dataobject als soort, velden gecontroleerd, soort vast, NordStyr één keer", async () => {
    const r = await call("POST", "/v1/reference/cabinets", "admin", { name: "Systemen", category: "architecture", owner_user_id: ids.owner });
    expect(r.status).toBe(201);
    const ac = (await r.json()).id;
    const s = await call("POST", `/v1/reference/cabinets/${ac}/items`, "owner", { title: "Salesforce", kind: "system" });
    expect(s.status).toBe(201);
    const sys = await s.json();
    expect(sys).toMatchObject({ kind: "system", is_nordstyr: false });
    const ok = { text: "", system: { catalog_name: "Salesforce", layer: "front_office", status: "in_use", eu: true } };
    expect((await call("POST", `/v1/reference/items/${sys.id}/versions`, "owner", { content: ok })).status).toBe(201);
    const bad = await call("POST", `/v1/reference/items/${sys.id}/versions`, "owner",
      { content: { text: "", system: { layer: "cloud", status: "in_use" } } });
    expect(bad.status).toBe(400);
    expect((await bad.json()).message).toMatch(/laag/);
    expect((await call("PATCH", `/v1/reference/items/${sys.id}`, "owner", { kind: "topic" })).status).toBe(400);
    expect((await json("GET", `/v1/reference/items/${sys.id}`, "reader")).kind).toBe("system");
    expect((await call("POST", `/v1/reference/cabinets/${ac}/items`, "owner", { title: "NordStyr", kind: "system", is_nordstyr: true })).status).toBe(201);
    expect((await call("POST", `/v1/reference/cabinets/${ac}/items`, "owner", { title: "NordStyr 2", kind: "system", is_nordstyr: true })).status).toBe(409);
    const list = await json("GET", `/v1/reference/cabinets/${ac}/items`, "reader");
    expect(list.items.map((i: { kind: string }) => i.kind).sort()).toEqual(["system", "system"]);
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
    expect(store.files.size).toBe(0);
  });
});
