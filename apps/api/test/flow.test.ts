// Procesvolgorde en beslispunten (stap 1): volgorde, soort, takken, onzichtbaar = weg, rechten = 404.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, teardown, token } from "./fixture.js";

const { app } = await import("../src/app.js");
const { sql } = await import("../src/db.js");

let ids: Record<string, string> = {};
const tk: Record<string, string> = {};
const call = async (method: string, path: string, who: string, body?: unknown) =>
  app.request(path, { method, headers: { authorization: `Bearer ${tk[who]}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (method: string, path: string, who: string, body?: unknown) => (await call(method, path, who, body)).json();
type Flow = { can_edit: boolean; items: { id: string; title: string; flow_kind: string; readiness: string; flow_parallel: boolean;
  depends_on: { id: string; node_id: string; title: string }[];
  branches: { id: string; label: string; kind: string; target_id: string | null; end_label: string | null }[] }[] };

const n: Record<string, string> = {};

beforeAll(async () => {
  ids = await setup();
  for (const [who, t, u] of [["owner", ids.t, ids.owner], ["reader", ids.t, ids.reader], ["other", ids.t2, ids.other]] as const)
    tk[who] = await token({ tenant_id: t, app_user_id: u });
  n.proc = (await json("POST", "/v1/library/nodes", "owner", { parent_id: ids.open, title: "Inkoop" })).id;
  for (const t of ["A", "B", "C", "D"]) n[t] = (await json("POST", "/v1/library/nodes", "owner", { parent_id: n.proc, title: t })).id;
  // D alleen voor C-level: de lezer (Werknemer) ziet hem niet.
  const [{ l1 }] = await sql`select id as l1 from app.org_levels where tenant_id = ${ids.t} and rank = 1`;
  expect((await call("PATCH", `/v1/library/nodes/${n.D}`, "owner", { org_level_id: l1, visible_upward: false })).status).toBe(200);
});
afterAll(async () => { await teardown(ids); });

describe("Procesvolgorde en beslispunten", () => {
  it("eigenaar ordent, maakt een beslispunt met takken", async () => {
    expect((await call("PATCH", `/v1/library/nodes/${n.D}/flow`, "owner", { after: n.B })).status).toBe(200);
    expect((await call("PATCH", `/v1/library/nodes/${n.B}/flow`, "owner", { flow_kind: "decision" })).status).toBe(200);
    expect((await call("POST", `/v1/library/nodes/${n.B}/branches`, "owner", { label: "Ja" })).status).toBe(201);
    expect((await call("POST", `/v1/library/nodes/${n.B}/branches`, "owner", { label: "Nee", kind: "node", target_id: n.D })).status).toBe(201);
    const stop = await json("POST", `/v1/library/nodes/${n.B}/branches`, "owner", { label: "Stop", kind: "end", end_label: "Afgewezen" });
    expect(stop.kind).toBe("end");
    const f = await json("GET", `/v1/library/nodes/${n.proc}/flow`, "owner") as Flow;
    expect(f.can_edit).toBe(true);
    expect(f.items.map((i) => i.title)).toEqual(["A", "B", "D", "C"]);
    const b = f.items[1].branches;
    expect(b.map((x) => x.label)).toEqual(["Ja", "Nee", "Stop"]);
    expect(b[1].target_id).toBe(n.D);
    expect(f.items[0].readiness).toBe("gap");
    // Tak verplaatsen en verwijderen
    expect((await call("PATCH", `/v1/library/nodes/${n.B}/branches/${stop.id}`, "owner", { after: null })).status).toBe(200);
    const f2 = await json("GET", `/v1/library/nodes/${n.proc}/flow`, "owner") as Flow;
    expect(f2.items[1].branches.map((x) => x.label)).toEqual(["Stop", "Ja", "Nee"]);
    expect((await call("DELETE", `/v1/library/nodes/${n.B}/branches/${stop.id}`, "owner")).status).toBe(204);
  });

  it("vrije plek: x en y samen, wissen kan, lezer 404", async () => {
    expect((await call("PATCH", `/v1/library/nodes/${n.D}/flow`, "owner", { x: 10 })).status).toBe(400);
    expect((await call("PATCH", `/v1/library/nodes/${n.D}/flow`, "owner", { x: 10, y: 20 })).status).toBe(200);
    const f = await json("GET", `/v1/library/nodes/${n.proc}/flow`, "owner") as Flow;
    expect(f.items.find((i) => i.id === n.D)).toMatchObject({ x: 10, y: 20 });
    expect((await call("PATCH", `/v1/library/nodes/${n.D}/flow`, "owner", { x: null, y: null })).status).toBe(200);
    expect((await call("PATCH", `/v1/library/nodes/${n.D}/flow`, "reader", { x: 1, y: 2 })).status).toBe(404);
  });
  it("uiterlijk van pijlen: label, kanten en knik; vorm gecontroleerd; lezer 404", async () => {
    const look = { label: "klaar", from: "r", to: "l", bx: 5, by: 6 };
    expect((await call("PATCH", `/v1/library/nodes/${n.D}/flow`, "owner", { look })).status).toBe(200);
    expect((await call("PATCH", `/v1/library/nodes/${n.D}/flow`, "owner", { look: { bx: 1 } })).status).toBe(400);
    expect((await call("PATCH", `/v1/library/nodes/${n.D}/flow`, "owner", { look: { kleur: "rood" } })).status).toBe(400);
    expect((await call("PATCH", `/v1/library/nodes/${n.D}/flow`, "reader", { look: null })).status).toBe(404);
    const f = await json("GET", `/v1/library/nodes/${n.proc}/flow`, "owner") as Flow;
    expect(f.items.find((i) => i.id === n.D)).toMatchObject({ look });
    const br = f.items.find((i) => i.branches.length)!.branches[0];
    const pb = await json("PATCH", `/v1/library/nodes/${f.items.find((i) => i.branches.length)!.id}/branches/${br.id}`, "owner", { look: { to: "t" } });
    expect(pb.look).toEqual({ to: "t" });
    expect((await call("PATCH", `/v1/library/nodes/${n.D}/flow`, "owner", { look: null })).status).toBe(200);
  });
  it("ongeldige invoer: tak op gewone taak, flow op een afdeling", async () => {
    expect((await call("POST", `/v1/library/nodes/${n.A}/branches`, "owner", { label: "X" })).status).toBe(400);
    expect((await call("GET", `/v1/library/nodes/${ids.open}/flow`, "owner")).status).toBe(404);
    expect((await call("PATCH", `/v1/library/nodes/${ids.open}/flow`, "owner", { flow_kind: "decision" })).status).toBe(400);
  });

  it("lezer: onzichtbare taak valt weg, tak springt eroverheen; wijzigen = 404", async () => {
    const f = await json("GET", `/v1/library/nodes/${n.proc}/flow`, "reader") as Flow;
    expect(f.can_edit).toBe(false);
    expect(f.items.map((i) => i.title)).toEqual(["A", "B", "C"]);
    const nee = f.items[1].branches.find((x) => x.label === "Nee")!;
    expect(nee.target_id).toBe(n.C);
    expect(JSON.stringify(f)).not.toContain(n.D);
    expect((await call("PATCH", `/v1/library/nodes/${n.C}/flow`, "reader", { after: null })).status).toBe(404);
    expect((await call("POST", `/v1/library/nodes/${n.B}/branches`, "reader", { label: "Misschien" })).status).toBe(404);
    expect((await call("PATCH", `/v1/library/nodes/${n.D}/flow`, "reader", { after: null })).status).toBe(404);
  });

  it("tegelijk en pas na: over processen heen, kring = 400, onzichtbaar = weg", async () => {
    n.proc2 = (await json("POST", "/v1/library/nodes", "owner", { parent_id: ids.open, title: "Leveranciers" })).id;
    n.E = (await json("POST", "/v1/library/nodes", "owner", { parent_id: n.proc2, title: "E" })).id;
    const p = await json("PATCH", `/v1/library/nodes/${n.C}/flow`, "owner", { flow_parallel: true });
    expect(p.flow_parallel).toBe(true);
    expect((await call("PATCH", `/v1/library/nodes/${n.proc}/flow`, "owner", { flow_parallel: true })).status).toBe(400);
    const dep = await json("POST", `/v1/library/nodes/${n.C}/dependencies`, "owner", { after_id: n.E });
    expect(dep.node_id).toBe(n.E);
    expect((await call("POST", `/v1/library/nodes/${n.C}/dependencies`, "owner", { after_id: n.E })).status).toBe(409);
    expect((await call("POST", `/v1/library/nodes/${n.A}/dependencies`, "owner", { after_id: n.D })).status).toBe(201);
    const cyc = await call("POST", `/v1/library/nodes/${n.E}/dependencies`, "owner", { after_id: n.C });
    expect(cyc.status).toBe(400);
    expect((await cyc.json()).message).toContain("kring");
    const f = await json("GET", `/v1/library/nodes/${n.proc}/flow`, "owner") as Flow;
    const c = f.items.find((i) => i.id === n.C)!;
    expect(c.flow_parallel).toBe(true);
    expect(c.depends_on).toEqual([{ id: dep.id, node_id: n.E, title: "E", look: null }]);
    expect((await call("PATCH", `/v1/library/nodes/${n.C}/dependencies/${dep.id}`, "owner", { look: { label: "na E", to: "l" } })).status).toBe(200);
    expect((await call("PATCH", `/v1/library/nodes/${n.C}/dependencies/${dep.id}`, "reader", { look: null })).status).toBe(404);
    const e = await json("GET", `/v1/library/nodes/${n.E}/dependencies`, "owner");
    expect(e.needed_by.map((x: { node_id: string }) => x.node_id)).toEqual([n.C]);
    expect(e.can_edit).toBe(true);
    // Lezer: A pas na D (onzichtbaar) valt weg; wijzigen = 404.
    const fr = await json("GET", `/v1/library/nodes/${n.proc}/flow`, "reader") as Flow;
    expect(fr.items.find((i) => i.id === n.A)!.depends_on).toEqual([]);
    expect(JSON.stringify(fr)).not.toContain(n.D);
    expect((await call("GET", `/v1/library/nodes/${n.D}/dependencies`, "reader")).status).toBe(404);
    expect((await call("POST", `/v1/library/nodes/${n.A}/dependencies`, "reader", { after_id: n.E })).status).toBe(404);
    expect((await call("DELETE", `/v1/library/nodes/${n.C}/dependencies/${dep.id}`, "reader")).status).toBe(404);
    expect((await call("DELETE", `/v1/library/nodes/${n.C}/dependencies/${dep.id}`, "owner")).status).toBe(204);
  });

  it("andere tenant ziet en raakt niets", async () => {
    expect((await call("GET", `/v1/library/nodes/${n.proc}/flow`, "other")).status).toBe(404);
    expect((await call("PATCH", `/v1/library/nodes/${n.A}/flow`, "other", { after: null })).status).toBe(404);
    expect((await call("POST", `/v1/library/nodes/${n.B}/branches`, "other", { label: "X" })).status).toBe(404);
    expect((await call("GET", `/v1/library/nodes/${n.A}/dependencies`, "other")).status).toBe(404);
    expect((await call("POST", `/v1/library/nodes/${n.A}/dependencies`, "other", { after_id: n.B })).status).toBe(404);
  });
});

describe("Overzicht Govern", () => {
  const ov = async (who: string) => (await json("GET", "/v1/overview/govern", who)) as {
    items: { label: string; total: number; ready: number }; gaps: { id: string }[]; groups: { id: string; total: number; ready: number }[];
    waiting: { id: string }[]; review_due: unknown[] };
  it("eigenaar ziet taken zonder gepubliceerde versie per afdeling; andere tenant en onzichtbare taken tellen niet mee", async () => {
    const o = await ov("owner");
    expect(o.items.total).toBeGreaterThanOrEqual(4);
    expect(o.gaps.map((g) => g.id)).toContain(n.A);
    const kast = o.groups.find((k) => k.id === ids.open)!;
    expect(kast.total).toBeGreaterThanOrEqual(4);
    expect(kast.ready).toBeLessThan(kast.total);
    const other = await ov("other");
    expect(other.gaps.some((g) => g.id === n.A)).toBe(false);
    expect(other.groups.some((k) => k.id === ids.open)).toBe(false);
  });
  it("lezer ziet D (alleen C-level) niet in de gaten", async () => {
    expect((await ov("reader")).gaps.some((g) => g.id === n.D)).toBe(false);
  });
});

describe("Overzicht Capture", () => {
  type Cap = { imported: number; empty_total: number; empty: { id: string; level: string; action: string; path: string | null }[]; mine_waiting: unknown[] };
  it("taken zonder stappen zijn lege plekken voor wie mag bijdragen; andere tenant ziet ze niet", async () => {
    const o = (await json("GET", "/v1/overview/capture", "owner")) as Cap;
    const a = o.empty.find((e) => e.id === n.A);
    expect(a?.level).toBe("Taak");
    expect(a?.action).toBe("describe");
    expect(a?.path).toContain("Inkoop");
    expect(o.empty_total).toBeGreaterThanOrEqual(3);
    const other = (await json("GET", "/v1/overview/capture", "other")) as Cap;
    expect(other.empty.some((e) => e.id === n.A)).toBe(false);
  });
  it("lezer ziet D (alleen C-level) niet en krijgt geen lege plekken waar hij niet mag bijdragen", async () => {
    const r = (await json("GET", "/v1/overview/capture", "reader")) as Cap;
    expect(r.empty.some((e) => e.id === n.D)).toBe(false);
  });
});

describe("Persoonlijke cijfers startpagina", () => {
  type Me = { waiting: { proposals: number; reviews: number }; health: { total: number; ok: number; unwritten: number; gaps: { id: string }[] }; delivered: { now: number; before: number } };
  it("eigenaar ziet eigen taken als gaten; lezer en andere tenant tellen niets mee", async () => {
    const o = (await json("GET", "/v1/overview/me", "owner")) as Me;
    expect(o.health.total).toBeGreaterThanOrEqual(1);
    expect(o.health.unwritten).toBeGreaterThanOrEqual(1);
    expect(o.health.gaps.map((g) => g.id)).toContain(n.A);
    const r = (await json("GET", "/v1/overview/me", "reader")) as Me;
    expect(r.health.gaps.some((g) => g.id === n.D)).toBe(false);
    const other = (await json("GET", "/v1/overview/me", "other")) as Me;
    expect(other.health.gaps.some((g) => g.id === n.A)).toBe(false);
    expect(typeof o.delivered.now).toBe("number");
  });
});
