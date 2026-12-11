// Processchema: afgeleid uit de volgorde (buildGraph) en getekend met elkjs-plaatsing; achter "Toon schema", klikbaar.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FlowItem } from "../src/api";
import { isMethodology, methodologyResponse } from "./methodology";
import { buildGraph } from "../src/components/flowGraph";
import { applyLook, layout, wrap } from "../src/components/flowLayout";

vi.mock("../src/auth", () => ({ accessToken: async () => "tk" }));
const item = (id: string, title: string, extra: Partial<FlowItem> = {}): FlowItem =>
  ({ id, title, flow_kind: "task", flow_lane: "main", flow_parallel: false, readiness: "ready", depends_on: [], branches: [], ...extra });
const has = (g: ReturnType<typeof buildGraph>, from: string, to: string, label?: string) =>
  g.edges.some((e) => e.from === from && e.to === to && (label === undefined || e.label === label));

describe("buildGraph", () => {
  it("hoofdlijn: start, taken in volgorde, einde", () => {
    const g = buildGraph([item("a", "A"), item("b", "B")]);
    expect(has(g, "start", "a")).toBe(true); expect(has(g, "a", "b")).toBe(true); expect(has(g, "b", "end:0")).toBe(true);
  });
  it("beslispunt: takken met label naar volgende, onderdeel en eigen einde; onzichtbaar doel weggelaten", () => {
    const g = buildGraph([item("a", "A"), item("d", "Akkoord?", { flow_kind: "decision", branches: [
      { id: "1", label: "Ja", kind: "next", target_id: null, end_label: null },
      { id: "2", label: "Nee", kind: "end", target_id: null, end_label: "Afgewezen" },
      { id: "3", label: "Twijfel", kind: "node", target_id: "a", end_label: null },
      { id: "4", label: "Geheim", kind: "node", target_id: "verborgen", end_label: null }] }), item("c", "C")]);
    expect(has(g, "d", "c", "Ja")).toBe(true);
    expect(g.nodes.find((n) => n.label === "Afgewezen")?.kind).toBe("end");
    expect(has(g, "d", "a", "Twijfel")).toBe(true);
    expect(g.edges.some((e) => e.to === "verborgen")).toBe(false);
    expect(g.edges.filter((e) => e.from === "d")).toHaveLength(3);   // geen standaardpijl naast de takken
  });
  it("tegelijk: splits- en samenvoegbalk rond de groep", () => {
    const g = buildGraph([item("a", "A"), item("b", "B"), item("c", "C", { flow_parallel: true }), item("e", "E")]);
    expect(has(g, "a", "fork:1")).toBe(true);
    expect(has(g, "fork:1", "b") && has(g, "fork:1", "c")).toBe(true);
    expect(has(g, "b", "join:1") && has(g, "c", "join:1")).toBe(true);
    expect(has(g, "join:1", "e")).toBe(true); expect(has(g, "b", "c")).toBe(false);
  });
  it("zijtak: buiten de hoofdlijn, via tak bereikt, sluit weer aan", () => {
    const g = buildGraph([item("d", "D?", { flow_kind: "decision", branches: [
      { id: "1", label: "Ja", kind: "next", target_id: null, end_label: null }, { id: "2", label: "Nee", kind: "node", target_id: "s", end_label: null }] }),
      item("s", "Herstel", { flow_lane: "side" }), item("b", "B")]);
    expect(has(g, "d", "b", "Ja")).toBe(true); expect(has(g, "d", "s", "Nee")).toBe(true); expect(has(g, "s", "b")).toBe(true);
    expect(g.nodes.find((n) => n.id === "s")?.side).toBe(true);
  });
  it("zijtakken met elk een eigen tak sluiten elk aan op de hoofdlijn, geen keten", () => {
    const g = buildGraph([item("d", "Bedrag?", { flow_kind: "decision", branches: [
      { id: "b1", label: "Tot 2.500", kind: "next", target_id: null, end_label: null },
      { id: "b2", label: "Tot 25.000", kind: "node", target_id: "f", end_label: null },
      { id: "b3", label: "Boven", kind: "node", target_id: "x", end_label: null }] }),
      item("f", "Financieel", { flow_lane: "side" }), item("x", "Directie", { flow_lane: "side" }),
      item("s1", "Screening", { flow_lane: "side" }), item("n", "Bestellen")]);
    expect(has(g, "f", "x")).toBe(false);
    expect(has(g, "f", "n")).toBe(true);
    expect(has(g, "d", "n", "Tot 2.500")).toBe(true);
  });
  it("pas na: stippelpijl binnen het proces, verwijzing van elders", () => {
    const g = buildGraph([item("a", "A"), item("b", "B", { flow_parallel: true, depends_on: [{ id: "x", node_id: "a", title: "A" }, { id: "y", node_id: "z", title: "Screening" }] })]);
    expect(g.edges.find((e) => e.from === "a" && e.to === "b" && e.dashed)?.label).toBe("pas na");   // binnen tegelijk-groep: zinvol
    // wachten op iets dat al eerder in de volgorde staat is overbodig en wordt niet getekend
    const seq = buildGraph([item("a", "A"), item("c", "C"), item("b", "B", { depends_on: [{ id: "x", node_id: "a", title: "A" }] })]);
    expect(seq.edges.some((e) => e.dashed)).toBe(false);
    expect(g.nodes.find((n) => n.id === "stub:z")).toMatchObject({ kind: "stub", label: "Screening", ref: "z" });
    expect(has(g, "stub:z", "b", "pas na")).toBe(true);
  });
  it("tekst breekt af op drie regels", () => { expect(wrap("een twee drie vier vijf zes zeven acht negen tien elf twaalf", 10)).toHaveLength(3); });
  it("elkjs plaatst van boven naar beneden", async () => {
    const p = await layout(buildGraph([item("a", "A"), item("b", "B")]));
    const y = (id: string) => p.nodes.find((n) => n.id === id)!.y;
    expect(y("start")).toBeLessThan(y("a")); expect(y("a")).toBeLessThan(y("b"));
    expect(p.edges.every((e) => e.points.length >= 2)).toBe(true);
  });
});

const flow = { id: "p", title: "Inkoop", position: 3, can_edit: false, items: [
  item("a", "Behoefte melden"), item("b", "Budget akkoord", { readiness: "waiting" }), item("c", "Bestellen", { readiness: "gap" })] };
function mockApi() {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => isMethodology(url) ? methodologyResponse() : new Response(JSON.stringify(
    url.endsWith("/flow") ? flow : url.endsWith("/proposals") ? [{ node_id: "b", version: 4 }] : {}),
    { status: 200, headers: { "content-type": "application/json" } })));
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });
const { FlowEditor } = await import("../src/pages/FlowEditor");

describe("applyLook (opgeslagen uiterlijk in het schema)", () => {
  it("tekst op een pijl, een knik en een vrij geplaatst blok", async () => {
    const items = [item("a", "A", { look: { label: "binnen 2 dagen", bx: 300, by: 90 } }), item("b", "B")];
    const p = applyLook(await layout(buildGraph(items)), new Map());
    const ab = p.edges.find((e) => e.from === "a" && e.to === "b")!;
    expect(ab.label).toBe("binnen 2 dagen");
    expect(ab.points).toHaveLength(3); expect(ab.points[1]).toEqual([300, 90]);
    expect(p.width).toBeGreaterThanOrEqual(300);
    const moved = applyLook(await layout(buildGraph([item("a", "A"), item("b", "B")])), new Map([["b", { x: 400, y: 10 }]]));
    expect(moved.nodes.find((n) => n.id === "b")!.x).toBe(400);
    expect(moved.edges.find((e) => e.from === "a" && e.to === "b")!.points).toHaveLength(2);
    expect(moved.width).toBeGreaterThan(400);
  });
});

describe("Toon schema", () => {
  it("standaard dicht; open tekent klikbare knopen", async () => {
    mockApi();
    render(<FlowEditor id="p" />);
    const btn = await screen.findByRole("button", { name: "Toon schema" });
    expect(screen.queryByRole("group", { name: "Schema Inkoop" })).toBeNull();
    fireEvent.click(btn);
    expect(await screen.findByRole("group", { name: "Schema Inkoop" }, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Taak Behoefte melden, klaar voor AI: openen/ }).getAttribute("href")).toBe("#/library/a");
    expect(screen.getByRole("link", { name: /Bestellen.*beschrijf deze taak/ }).getAttribute("href")).toBe("#/library/c/beschrijf");
    fireEvent.click(screen.getByRole("link", { name: /Budget akkoord.*voorstel openen/ }));
    await waitFor(() => expect(window.location.hash).toBe("#/proposals/b/4"));
    fireEvent.click(screen.getByRole("button", { name: "Verberg schema" }));
    expect(screen.queryByRole("group", { name: "Schema Inkoop" })).toBeNull();
  });
  it("blijft dicht, ook als het eerder open stond", async () => {
    mockApi(); localStorage.setItem("nordstyr.flowSchema", "open");
    render(<FlowEditor id="p" />);
    await screen.findByRole("button", { name: "Toon schema" });
    expect(screen.queryByRole("group", { name: "Schema Inkoop" })).toBeNull();
  });
});
