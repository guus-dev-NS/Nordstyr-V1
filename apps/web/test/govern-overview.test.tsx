// Overzicht Govern: tegels, balken per afdeling en het aandachtblok.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GovernOverview } from "../src/pages/GovernOverview";

vi.mock("../src/api", () => ({ api: vi.fn(async () => ({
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
  expect(screen.getByRole("progressbar", { name: "Finance" }).getAttribute("aria-valuenow")).toBe("75");
  expect(document.querySelector(".kpi.tone-warn")).toBeTruthy();
  expect(screen.getByText("Beoordeel").getAttribute("href")).toBe("#/proposals/p1/3");
  expect(screen.getByText(/Review verlopen: Klachtafhandeling/)).toBeTruthy();
  expect(screen.getByText(/Factuur controleren/)).toBeTruthy();
});
