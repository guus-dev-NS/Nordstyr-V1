// Overzicht Capture: tegels en aandachtblok met actieknoppen.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CaptureOverview } from "../src/pages/CaptureOverview";

vi.mock("../src/api", () => ({ api: vi.fn(async () => ({
  imported: 14, mine_waiting: [{ id: "p", title: "X", version: 2, created_at: "2026-12-10T10:00:00Z" }],
  stale_drafts: [{ id: "d1", title: "Onboarding", days: 12 }], empty_total: 2,
  empty: [{ id: "a", title: "Offerte opstellen", level: "Proces", action: "import", path: "Sales" },
          { id: "b", title: "Factuur controleren", level: "Taak", action: "describe", path: "Finance › Facturatie" }],
})) }));
afterEach(cleanup);

it("toont tegels en lege plekken met Importeer/Beschrijf, plus stilstaand concept", async () => {
  render(<CaptureOverview />);
  await waitFor(() => expect(screen.getByText("14")).toBeTruthy());
  expect(screen.getByText("Importeer").getAttribute("href")).toBe("#/import");
  expect(screen.getByText("Beschrijf").getAttribute("href")).toBe("#/library/b/beschrijf");
  expect(screen.getByText(/staat 12 dagen stil/)).toBeTruthy();
});
