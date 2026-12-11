// Procesvolgorde: eigenaar ziet pijltjes en opties, lezer niet; verplaatsen stuurt PATCH met 'after' en geeft ongedaan maken.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isMethodology, methodologyResponse } from "./methodology";
vi.mock("../src/auth", () => ({ accessToken: async () => "tk" }));
const calls: { url: string; method: string; body?: unknown }[] = [];
const item = (id: string, title: string, extra = {}) => ({ id, title, flow_kind: "task", flow_lane: "main", flow_parallel: false, readiness: "ready", depends_on: [], branches: [], ...extra });
const flow = (can_edit: boolean) => ({ id: "p", title: "Inkoop", position: 3, can_edit, items: [
  item("a", "Behoefte melden"),
  item("b", "Budget akkoord?", { flow_kind: "decision", readiness: "waiting", branches: [
    { id: "x", label: "Ja", kind: "next", target_id: null, end_label: null }, { id: "y", label: "Nee", kind: "end", target_id: null, end_label: "Afgewezen" }] }),
  item("c", "Bestellen", { readiness: "gap", flow_parallel: true, depends_on: [{ id: "d1", node_id: "z", title: "Screening" }] })] });
function mockApi(can_edit: boolean) {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (isMethodology(url)) return methodologyResponse();
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body as string) : undefined });
    return new Response(JSON.stringify(url.endsWith("/flow") && (init?.method ?? "GET") === "GET" ? flow(can_edit) : {}), { status: 200, headers: { "content-type": "application/json" } });
  }));
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const { FlowEditor } = await import("../src/pages/FlowEditor");

describe("Procesvolgorde", () => {
  it("lezer ziet volgorde, takken en klaarheid, geen bewerkknoppen", async () => {
    mockApi(false);
    render(<FlowEditor id="p" />);
    expect(await screen.findByText("Behoefte melden")).toBeTruthy();
    expect(screen.getByText("Nee")).toBeTruthy();
    expect(screen.getByText("klaar")).toBeTruthy(); expect(screen.getByText("wacht")).toBeTruthy(); expect(screen.getByText("nog te beschrijven")).toBeTruthy();
    expect(screen.getByText("tegelijk")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Screening" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: /Omlaag/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /^Opties/ })).toBeNull();
  });

  it("eigenaar verplaatst met pijltje en kan ongedaan maken", async () => {
    mockApi(true);
    render(<FlowEditor id="p" />);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Omlaag: Behoefte melden" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")).toMatchObject({ url: expect.stringContaining("/nodes/a/flow"), body: { after: "b" } });
    fireEvent.click(await screen.findByRole("button", { name: "Ongedaan maken" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH").length).toBe(2));
    expect(calls.filter((c) => c.method === "PATCH")[1].body).toEqual({ after: null });
  });

  it("opties: beslispunt toont takken, tak toevoegen en pas-na kiezen", async () => {
    mockApi(true);
    render(<FlowEditor id="p" />);
    fireEvent.click((await screen.findAllByRole("menuitem", { name: /^Opties/ }))[1]);
    expect((screen.getByLabelText("Beslispunt") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Tak toevoegen" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/nodes/b/branches"))).toBe(true));
    expect(screen.getByRole("button", { name: "Pas na toevoegen" })).toBeTruthy();
  });
});

describe("schema: wie voert uit", () => {
  it("uitvoerder (AI-agent of collega) gaat voor eigenaar; tooltip noemt beide", async () => {
    const { who } = await import("../src/components/flowGraph");
    const owner = { kind: "user", id: "u", name: "Eva", via: "Proces" } as const;
    const ai = who(item("a", "A", { people: { owner, performer: { kind: "agent", id: "g", name: "Inkoopbot", via: null } } }) as never);
    expect(ai).toMatchObject({ text: "AI: Inkoopbot", ai: true });
    expect(ai?.tip).toContain("Eigenaar: Eva (via Proces)");
    expect(ai?.rows).toEqual([["Eigenaar", "Eva (via Proces)"], ["Uitvoerder", "Inkoopbot · AI-agent"]]);
    expect(who(item("b", "B", { people: { owner, performer: null } }) as never)).toMatchObject({ text: "eigenaar: Eva", ai: false });
    expect(who(item("c", "C") as never)).toBeUndefined();
  });
});
