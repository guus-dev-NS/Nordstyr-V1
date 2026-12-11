// Govern-AI: bevindingen van het model worden voorstellen (nooit publicatie), alleen binnen wat de gebruiker mag zien/bijdragen.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setup, teardown, token } from "./fixture.js";
import { validateAnalysis } from "../src/capture/analyze.js";

const { app } = await import("../src/app.js");
const { sql } = await import("../src/db.js");
let ids: Record<string, string>; const tk: Record<string, string> = {};
const sent: { response_format: { json_schema: { name: string } }; messages: { content: string }[] }[] = [];
let out: unknown;
const analyze = (who: string, body: unknown = {}) => app.request("/v1/govern/analyze", { method: "POST",
  headers: { authorization: `Bearer ${tk[who]}`, "content-type": "application/json" }, body: JSON.stringify(body) });

beforeAll(async () => {
  ids = await setup();
  for (const [who, t, u] of [["owner", ids.t, ids.owner], ["reader", ids.t, ids.reader], ["other", ids.t2, ids.other]] as const)
    tk[who] = await token({ tenant_id: t, app_user_id: u });
  vi.stubEnv("MISTRAL_API_KEY", "test-key");
  vi.stubGlobal("fetch", (async (_u: unknown, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }));
  }) as typeof fetch);
});
afterAll(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await teardown(ids); });

describe("validateAnalysis", () => {
  it("gooit verzonnen ids, lege en onbekende bevindingen weg", () => {
    const known = new Set(["a", "b"]);
    const f = (o: object) => ({ kind: "gap", node_id: "a", related_ids: [], title: "T", rationale: "R", proposed_text: "X", ...o });
    const r = validateAnalysis({ summary: "s", findings: [f({}), f({ kind: "boem" }), f({ title: "" }), f({ node_id: "zzz" }), f({ related_ids: ["b", "a", "q"] })] }, known);
    expect(r.findings.map((x) => [x.node_id, x.related_ids, x.proposed_text])).toEqual([["a", [], "X"], ["", [], ""], ["a", ["b"], "X"]]);
    expect(() => validateAnalysis({}, known)).toThrow();
  });
});

describe("POST /v1/govern/analyze", () => {
  it("eigenaar: bevinding met tekst wordt voorstel, onbekend id niet; model krijgt alleen gepubliceerde tekst als data", async () => {
    out = { summary: "Klein hiaat.", findings: [
      { kind: "gap", node_id: ids.open, related_ids: [], title: "Termijn ontbreekt", rationale: "Geen termijn genoemd.", proposed_text: "# Handboek\n\nTermijn: 5 dagen." },
      { kind: "conflict", node_id: "00000000-0000-0000-0000-000000000000", related_ids: [], title: "Verzonnen", rationale: "x", proposed_text: "y" }] };
    const r = await analyze("owner");
    expect(r.status).toBe(200);
    const b = await r.json() as { findings: { node_id: string; proposal: { version: number } | null; node_title: string | null }[]; pages: number };
    expect(b.pages).toBe(1);
    expect(b.findings[0]).toMatchObject({ node_id: ids.open, node_title: "Handboek", proposal: { version: 2 } });
    expect(b.findings[1]).toMatchObject({ node_id: "", proposal: null });
    expect(sent[0].response_format.json_schema.name).toBe("analysis");
    expect(sent[0].messages[1].content).toContain("Welkom");
    expect(sent[0].messages[1].content).not.toContain("Directie");
    const v = await sql`select version, status, content, review_note, created_by from gov_library.node_versions where node_id = ${ids.open} order by version`;
    expect(v.map((x) => x.status)).toEqual(["published", "proposed"]);
    expect(v[1].content).toMatchObject({ format: "markdown" });
    const [{ n }] = await sql`select count(*)::int as n from app.ai_runs where tenant_id = ${ids.t} and route = 'govern.analyze' and status = 'ok'`;
    expect(n).toBe(1);
  });
  it("tweede run maakt geen tweede voorstel op hetzelfde item", async () => {
    const b = await (await analyze("owner")).json() as { findings: { proposal: unknown }[] };
    expect(b.findings[0].proposal).toBeNull();
  });
  it("lezer mag geen voorstel doen: bevinding zonder voorstel; andere tenant ziet niets van deze kennis", async () => {
    await sql`delete from gov_library.node_versions where node_id = ${ids.open} and status = 'proposed'`;
    const b = await (await analyze("reader")).json() as { findings: { proposal: unknown }[] };
    expect(b.findings[0].proposal).toBeNull();
    const o = await (await analyze("other")).json() as { pages: number };
    expect(o.pages).toBe(0);
  });
  it("zonder model: 503", async () => {
    vi.stubEnv("MISTRAL_API_KEY", "");
    expect((await analyze("owner")).status).toBe(503);
    vi.stubEnv("MISTRAL_API_KEY", "test-key");
  });
});
