// Instellingen > Richtlijnen & bronnen: beheerder ziet "toevoegen", lezer niet; onderwerp toont goedgekeurde inhoud en bronnen.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/auth", () => ({ accessToken: async () => "tk" }));
function mockApi(routes: Record<string, unknown>) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const key = Object.keys(routes).find((k) => url.endsWith(k));
    return new Response(JSON.stringify(key ? routes[key] : []), { status: 200, headers: { "content-type": "application/json" } });
  }));
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const { Reference } = await import("../src/pages/Reference");
const cab = { id: "c1", name: "Personeelsbeleid", category: "hr", description: null, owner_user_id: "u", owner: "Eva", owns: false, items: 1 };

describe("Richtlijnen & bronnen", () => {
  it("beheerder kan een afdeling toevoegen; kasten met soort en eigenaar", async () => {
    mockApi({ "/v1/reference/cabinets": { can_manage: true, cabinets: [cab] } });
    render(<Reference />);
    expect(await screen.findByText("Personeelsbeleid")).toBeTruthy();
    expect(screen.getByText(/Eva/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Richtlijnengroep toevoegen" })).toBeTruthy();
  });

  it("lezer kan niets toevoegen", async () => {
    mockApi({ "/v1/reference/cabinets": { can_manage: false, cabinets: [cab] } });
    render(<Reference />);
    expect(await screen.findByText("Personeelsbeleid")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Richtlijnengroep toevoegen" })).toBeNull();
  });

  it("onderwerp: lezer ziet inhoud en bron, kan voorstellen", async () => {
    mockApi({ "/v1/reference/items/i1": { id: "i1", title: "Verlof", cabinet_id: "c1", cabinet: "HR", owner: "Eva", owns: false,
      versions: [{ version: 1, status: "published", content: { format: "markdown", text: "25 dagen per jaar" }, note: null, review_note: null, created_at: "", created_by: "Eva" }],
      sources: [{ id: "s1", system: "AFAS", label: "Verlofregeling", ref: "https://x.test" }] } });
    render(<Reference cabinet="item" item="i1" />);
    expect(await screen.findByText("25 dagen per jaar")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Wijziging voorstellen" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Bronnen/ }));
    expect(screen.getByRole("link", { name: "Verlofregeling" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Verwijderen" })).toBeNull();
  });
});
