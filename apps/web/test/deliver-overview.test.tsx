// Overzicht Deliver: tegels, balken per AI-toepassing en het aandachtblok.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DeliverOverview } from "../src/pages/DeliverOverview";

vi.mock("../src/api", () => ({ api: vi.fn(async () => ({
  days: 7, scope: "organization", total: 12,
  clients: [{ client: "Copilot", n: 9 }, { client: "Claude", n: 3 }],
  no_context: { total: 2, items: [{ query: "Hoe boek ik een creditnota?", client: "Copilot", n: 2 }] },
  top_pages: [{ id: "p1", title: "Klachtenproces", deliveries: 5 }],
  open_proposals: [{ id: "p1", title: "Klachtenproces", version: 3, deliveries: 5 }],
})) }));
afterEach(cleanup);

it("toont tegels, balken en aandachtspunten met actieknoppen", async () => {
  render(<DeliverOverview />);
  await waitFor(() => expect(screen.getByText("Copilot")).toBeTruthy());
  expect(screen.getByText("12")).toBeTruthy();
  expect(screen.getByText(/gaf niets/)).toBeTruthy();
  expect(screen.getByText("Beoordeel").getAttribute("href")).toBe("#/proposals/p1/3");
  expect(screen.getByText("Beschrijf").getAttribute("href")).toBe("#/capture");
});
