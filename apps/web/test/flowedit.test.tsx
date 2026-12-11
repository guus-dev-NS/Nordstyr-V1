// Schema-editor: canvas-handelingen worden één aanroep op de bestaande flow-API; pijlen weten welke tak/afhankelijkheid ze zijn.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FlowItem } from "../src/api";
import { isMethodology, methodologyResponse } from "./methodology";
import { addOp, afterAt, connect, draftItems, impact, prevOf, type Op } from "../src/components/flowEdit";
import { buildGraph, type GNode } from "../src/components/flowGraph";

vi.mock("../src/auth", () => ({ accessToken: async () => "tk" }));
const item = (id: string, title: string, extra: Partial<FlowItem> = {}): FlowItem =>
  ({ id, title, flow_kind: "task", flow_lane: "main", flow_parallel: false, readiness: "ready", depends_on: [], branches: [], ...extra });
const n = (id: string, kind: GNode["kind"], label = id, ref?: string): GNode => ({ id, kind, label, ref });
const items = [item("a", "A"), item("d", "D?", { flow_kind: "decision", branches: [{ id: "x", label: "Ja", kind: "next", target_id: null, end_label: null }] }), item("c", "C")];

describe("connect", () => {
  it("beslispunt naar taak = tak naar onderdeel, naar einde = eindtak", () => {
    expect(connect(n("d", "decision"), n("a", "task"), items)).toMatchObject({ t: "branch", decision: "d", label: "Nee", kind: "node", target_id: "a" });
    expect(connect(n("d", "decision"), n("end:1", "end", "Afgewezen"), items)).toMatchObject({ t: "branch", kind: "end", end_label: "Afgewezen" });
  });
  it("pijl in pas-na-stand of vanaf verwijzing = pas na", () => {
    expect(connect(n("a", "task"), n("c", "task"), items, "dep")).toMatchObject({ t: "dep", node: "c", after_id: "a" });
    expect(connect(n("stub:z", "stub", "Z", "z"), n("c", "task"), items)).toMatchObject({ t: "dep", after_id: "z" });
  });
  it("weigert onzin en dubbele pijlen", () => {
    expect(connect(n("c", "task"), n("end:0", "end"), items)).toHaveProperty("error");   // c is al de laatste
    expect(connect(n("start", "start"), n("a", "task"), items)).toHaveProperty("error"); // a is al de eerste
    expect(connect(n("a", "task"), n("a", "task"), items)).toHaveProperty("error");
    expect(connect(n("a", "task"), n("start", "start"), items)).toHaveProperty("error");
    expect(connect(n("a", "task"), n("d", "decision"), items)).toHaveProperty("error");  // bestaat al
    const dep = [item("a", "A"), item("c", "C", { depends_on: [{ id: "1", node_id: "a", title: "A" }] })];
    expect(connect(n("a", "task"), n("c", "task"), dep, "dep")).toHaveProperty("error");
  });
});

describe("volgorde tekenen", () => {
  const seq = [item("a", "A"), item("b", "B"), item("c", "C"), item("e", "E")];
  const order = (ops: Op[]) => draftItems(seq, ops).map((i) => `${i.id}${i.flow_parallel ? "+" : ""}`).join(" ");
  const go = (from: GNode, to: GNode, list = seq, insert = false) => { const r = connect(from, to, list, "seq", insert); if ("error" in r) throw new Error(r.error); const { text: _t, ...op } = r; return [op as Op]; };
  it("eerste pijl uit een laatste blok: doel komt erna", () => {
    expect(order(go(n("e", "task"), n("a", "task")))).toBe("b c e a");
  });
  it("tweede pijl uit een blok: doel start tegelijk met de volgende", () => {
    expect(order(go(n("a", "task"), n("e", "task")))).toBe("a b e+ c");
  });
  it("pijlpunt omhangen voegt tussen", () => {
    expect(order(go(n("a", "task"), n("e", "task"), seq, true))).toBe("a e b c");
  });
  it("Start: omhangen zet vooraan, tweede pijl start tegelijk; naar Einde zet achteraan", () => {
    expect(order(go(n("start", "start"), n("c", "task"), seq, true))).toBe("c a b e");
    expect(order(go(n("start", "start"), n("c", "task")))).toBe("a c+ b e");
    expect(order(go(n("b", "task"), n("end:0", "end")))).toBe("a c e b");
  });
  it("opslaan stuurt tegelijk mee", async () => {
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => { calls.push({ url, body: String(init.body) }); return new Response("{}", { status: 200 }); }));
    const { execOp } = await import("../src/components/flowEdit");
    await execOp({ t: "move", id: "e", after: "b", parallel: true }, "p", new Map());
    expect(JSON.parse(calls[0].body)).toEqual({ after: "b", flow_parallel: true });
    vi.unstubAllGlobals();
  });
});

describe("volgorde op het canvas", () => {
  const ys = new Map([["a", 100], ["d", 200], ["c", 300]]);
  it("afterAt: plek uit hoogte, versleept onderdeel telt niet mee", () => {
    expect(afterAt(items, ys, 50)).toBeNull();
    expect(afterAt(items, ys, 250)).toBe("d");
    expect(afterAt(items, ys, 350, "c")).toBe("d");
    expect(afterAt(items, ys, 150, "a")).toBeNull();
  });
  it("prevOf", () => { expect(prevOf(items, "c")).toBe("d"); expect(prevOf(items, "a")).toBeNull(); });
});

describe("concept en impactmelding", () => {
  const ids = (l: FlowItem[]) => l.map((i) => i.id);
  it("past handelingen lokaal toe zonder iets te versturen", () => {
    const ops: Op[] = [{ t: "move", id: "c", after: null }, { t: "add", id: "new:1", kind: "task", title: "N", after: "a" }, { t: "remove", id: "d" }];
    expect(ids(draftItems(items, ops))).toEqual(["c", "a", "new:1"]);
  });
  it("een nieuw onderdeel weer verwijderen haalt de handeling uit het concept", () => {
    let ops = addOp(items, [], { t: "add", id: "new:2", kind: "task", title: "N", after: "a" });
    ops = addOp(items, ops, { t: "move", id: "c", after: "new:2" });
    ops = addOp(items, ops, { t: "remove", id: "new:2" });
    expect(ops).toEqual([{ t: "move", id: "c", after: "a" }]);
  });
  it("impact noemt verwijderde inhoud en verwijzingen buiten het proces", () => {
    const base = [item("a", "A"), item("c", "C", { readiness: "waiting", depends_on: [{ id: "1", node_id: "x", title: "X" }] })];
    const r = impact(base, [{ t: "remove", id: "a" }, { t: "undep", node: "c", did: "1" }, { t: "dep", node: "c", did: "new:3", after_id: "y", title: "Y" }]);
    expect(r.severe).toBe(true);
    expect(r.lines.join("|")).toContain('"A" (heeft gepubliceerde inhoud)');
    expect(r.lines.join("|")).toContain("ander proces");
    expect(impact(base, [{ t: "move", id: "c", after: null }]).severe).toBe(false);
  });
});

describe("buildGraph metadata", () => {
  it("takken en pas-na-pijlen dragen hun id; volgordepijlen niet", () => {
    const g = buildGraph([...items.slice(0, 2), item("c", "C", { flow_parallel: false, depends_on: [{ id: "dep1", node_id: "z", title: "Z" }] })]);
    expect(g.edges.find((e) => e.from === "d")?.branch).toEqual({ decision: "d", id: "x" });
    expect(g.edges.find((e) => e.from === "stub:z")?.dep).toEqual({ node: "c", id: "dep1" });
    expect(g.edges.find((e) => e.from === "a")?.branch).toBeUndefined();
  });
});

describe("Bewerk schema-knop", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  const mock = (can_edit: boolean) => vi.stubGlobal("fetch", vi.fn(async (url: string) => isMethodology(url) ? methodologyResponse() : new Response(JSON.stringify(
    { id: "p", title: "Inkoop", position: 3, can_edit, items }), { status: 200, headers: { "content-type": "application/json" } })));
  it("alleen met bewerkrecht", async () => {
    const { FlowEditor } = await import("../src/pages/FlowEditor");
    mock(false); render(<FlowEditor id="p" />);
    await screen.findByText("A");
    expect(screen.queryByRole("button", { name: "Bewerk schema" })).toBeNull();
    cleanup(); mock(true); render(<FlowEditor id="p" />);
    expect(await screen.findByRole("button", { name: "Bewerk schema" })).toBeTruthy();
  });
});

describe("hernoemen en plek", () => {
  it("rename en pos komen in het concept en vervallen als ze niets veranderen", () => {
    let ops: Op[] = addOp(items, [], { t: "rename", id: "a", title: "Nieuw" });
    ops = addOp(items, ops, { t: "pos", id: "a", x: 10, y: 20 });
    expect(draftItems(items, ops)[0]).toMatchObject({ title: "Nieuw", x: 10, y: 20 });
    expect(addOp(items, ops, { t: "rename", id: "a", title: "A" }).some((o) => o.t === "rename")).toBe(false);
    expect(addOp(items, ops, { t: "pos", id: "a", x: null, y: null }).some((o) => o.t === "pos")).toBe(false);
    expect(impact(items, ops).lines.join("|")).toMatch(/Hernoemd.*Plek/s);
  });
  it("hernoemen van een nieuw onderdeel past de toevoeging aan; verwijderen haalt pos weg", () => {
    let ops: Op[] = [{ t: "add", id: "new:9", kind: "task", title: "X", after: null }];
    ops = addOp(items, ops, { t: "rename", id: "new:9", title: "Y" });
    expect(ops).toEqual([{ t: "add", id: "new:9", kind: "task", title: "Y", after: null }]);
    ops = addOp(items, [{ t: "pos", id: "c", x: 1, y: 2 }], { t: "remove", id: "c" });
    expect(ops).toEqual([{ t: "remove", id: "c" }]);
  });
});

describe("tak wijzigen", () => {
  it("wijzigingen aan dezelfde tak worden samengevoegd; nieuwe tak neemt ze over", () => {
    let ops: Op[] = addOp(items, [], { t: "rebranch", decision: "d", bid: "x", label: "Akkoord" });
    ops = addOp(items, ops, { t: "rebranch", decision: "d", bid: "x", kind: "node", target_id: "c" });
    expect(ops).toEqual([{ t: "rebranch", decision: "d", bid: "x", label: "Akkoord", kind: "node", target_id: "c" }]);
    expect(draftItems(items, ops)[1].branches[0]).toMatchObject({ label: "Akkoord", kind: "node", target_id: "c" });
    const nb: Op[] = [{ t: "branch", decision: "d", bid: "new:5", label: "Nee", kind: "end", end_label: "Einde" }];
    expect(addOp(items, nb, { t: "rebranch", decision: "d", bid: "new:5", label: "Afgewezen" })).toEqual([{ ...nb[0], label: "Afgewezen" }]);
  });
});

describe("uiterlijk van pijlen", () => {
  const seq = [item("a", "A", { look: { label: "klaar" } }), item("b", "B")];
  it("volgordepijl draagt eigenaar en uiterlijk; tak en pas na hun eigen uiterlijk", () => {
    const g = buildGraph(seq);
    expect(g.edges.find((e) => e.from === "a" && e.to === "b")).toMatchObject({ owner: "a", look: { label: "klaar" } });
    const dec = [item("d", "D?", { flow_kind: "decision", branches: [{ id: "x", label: "Ja", kind: "end", target_id: null, end_label: "Einde", look: { bx: 1, by: 2 } }] })];
    expect(buildGraph(dec).edges.find((e) => e.branch)?.look).toEqual({ bx: 1, by: 2 });
  });
  it("één wijziging per pijl; terug naar het origineel valt weg; impact telt pijlen", () => {
    let ops = addOp(seq, [], { t: "look", id: "a", look: { label: "klaar", bx: 5, by: 6 } });
    ops = addOp(seq, ops, { t: "look", id: "a", look: { label: "klaar", bx: 7, by: 8 } });
    expect(ops).toHaveLength(1);
    expect(draftItems(seq, ops)[0].look).toEqual({ label: "klaar", bx: 7, by: 8 });
    expect(impact(seq, ops).lines.join(" ")).toContain("1 pijl");
    expect(addOp(seq, ops, { t: "look", id: "a", look: { label: "klaar" } })).toHaveLength(0);
  });
});
