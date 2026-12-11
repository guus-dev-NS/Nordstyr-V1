// Overzicht Govern: tegels, balken per afdeling en het aandachtblok.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../src/api";
import { GovernOverview } from "../src/pages/GovernOverview";

vi.mock("../src/api", () => ({ api: vi.fn(async (_p: string) => ({
  waiting: [{ id: "p1", title: "Inkoopproces", version: 3, created_at: "2026-12-10T10:00:00Z" }],
  review_due: [{ id: "p2", title: "Klachtafhandeling", due_at: "2026-12-08T00:00:00Z" }],
  items: { label: "Taak", total: 4, ready: 3 },
  gaps: [{ id: "t1", title: "Factuur controleren", path: "Finance › Facturatie" }],
  groups: [{ id: "k1", title: "Finance", total: 4, ready: 3 }],
})) }));
afterEach(cleanup);

it("toont tegels, balken per afdeling en aandachtspunten met actieknoppen", async () => {
  render(<GovernOverview />);
  await waitFor(() => expect(screen.getByText("Finance")).toBeTruthy());
  expect(screen.getAllByText("75%").length).toBe(2);
  expect(screen.getAllByText("75%").length).toBeGreaterThan(1);
  expect(document.querySelector(".kpi.tone-warn")).toBeTruthy();
  expect(screen.getByText("Beoordeel").getAttribute("href")).toBe("#/proposals/p1/3");
  expect(screen.getByText(/Review verlopen: Klachtafhandeling/)).toBeTruthy();
  expect(screen.getByText(/Factuur controleren/)).toBeTruthy();
});

it("Analyseer toont samenvatting met link naar het voorstel", async () => {
  render(<GovernOverview />);
  await waitFor(() => expect(screen.getByText("Finance")).toBeTruthy());
  vi.mocked(api).mockResolvedValueOnce({ summary: "Twee punten.", pages: 5, model: "m", findings: [
    { kind: "gap", node_id: "n1", title: "Termijn ontbreekt", rationale: "", node_title: "Inkoop", proposal: { version: 2 } }] } as never);
  fireEvent.click(screen.getByText("✦ Analyseer met AI"));
  await waitFor(() => expect(screen.getByText("Naar Voorstellen").getAttribute("href")).toBe("#/proposals"));
  expect(vi.mocked(api)).toHaveBeenCalledWith("/v1/govern/analyze", { method: "POST", body: {} });
});

it("Analyseer wijst naar AI-model als er geen Govern-model is", async () => {
  render(<GovernOverview />);
  await waitFor(() => expect(screen.getByText("Finance")).toBeTruthy());
  vi.mocked(api).mockRejectedValueOnce(Object.assign(new Error("no_model"), { status: 503 }));
  fireEvent.click(screen.getByText("✦ Analyseer met AI"));
  await waitFor(() => expect(screen.getByText(/Kies er een/).getAttribute("href")).toBe("#/admin/ai-model"));
});
