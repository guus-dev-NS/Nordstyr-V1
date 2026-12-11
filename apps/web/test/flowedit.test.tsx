// Schema-editor: canvas-handelingen worden één aanroep op de bestaande flow-API; pijlen weten welke tak/afhankelijkheid ze zijn.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FlowItem } from "../src/api";
import { afterAt, connect, prevOf } from "../src/components/flowEdit";
import { buildGraph, type GNode } from "../src/components/flowGraph";

vi.mock("../src/auth", () => ({ accessToken: async () => "tk" }));
const item = (id: string, title: string, extra: Partial<FlowItem> = {}): FlowItem =>
  ({ id, title, flow_kind: "task", flow_lane: "main", flow_parallel: false, readiness: "ready", depends_on: [], branches: [], ...extra });
const n = (id: string, kind: GNode["kind"], label = id, ref?: string): GNode => ({ id, kind, label, ref });
const items = [item("a", "A"), item("d", "D?", { flow_kind: "decision", branches: [{ id: "x", label: "Ja", kind: "next", target_id: null, end_label: null }] }), item("c", "C")];

describe("connect", () => {
  it("beslispunt naar taak = tak naar onderdeel, naar einde = eindtak", () => {
    expect(connect(n("d", "decision"), n("a", "task"), items)).toMatchObject({ url: "/v1/library/nodes/d/branches", method: "POST", body: { label: "Nee", kind: "node", target_id: "a" } });
    expect(connect(n("d", "decision"), n("end:1", "end", "Afgewezen"), items)).toMatchObject({ body: { kind: "end", end_label: "Afgewezen" } });
  });
  it("taak of verwijzing naar taak = pas na", () => {
    expect(connect(n("a", "task"), n("c", "task"), items)).toMatchObject({ url: "/v1/library/nodes/c/dependencies", body: { after_id: "a" } });
    expect(connect(n("stub:z", "stub", "Z", "z"), n("c", "task"), items)).toMatchObject({ body: { after_id: "z" } });
  });
  it("weigert onzin en dubbele afhankelijkheden", () => {
    expect(connect(n("a", "task"), n("end:0", "end"), items)).toHaveProperty("error");
    expect(connect(n("start", "start"), n("a", "task"), items)).toHaveProperty("error");
    expect(connect(n("a", "task"), n("a", "task"), items)).toHaveProperty("error");
    const dep = [item("a", "A"), item("c", "C", { depends_on: [{ id: "1", node_id: "a", title: "A" }] })];
    expect(connect(n("a", "task"), n("c", "task"), dep)).toHaveProperty("error");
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
  const mock = (can_edit: boolean) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(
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
