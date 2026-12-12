// Platform > Demo-omgevingen: set laden met voortgang, reset alleen na naam typen.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const calls: string[] = [];
vi.mock("../src/api", () => ({
  api: vi.fn(async (path: string, init?: { method?: string }) => {
    calls.push(`${init?.method ?? "GET"} ${path}`);
    if (path === "/platform/demo") return { sets: [{ code: "installatie", name: "Installatiebedrijf" }], events: [],
      tenants: [{ id: "d1", name: "Demo BV", loaded_set: null, loaded_at: null }] };
    if (path.endsWith("/load")) return { phase: "knopen", done: 1, total: 2, finished: false };
    if (path.endsWith("/load/step")) return { phase: "klaar", done: 2, total: 2, finished: true };
    return {};
  }),
}));
import { PlatformDemo } from "../src/pages/PlatformDemo";

afterEach(() => { cleanup(); calls.length = 0; });

it("laadt een set in stappen", async () => {
  render(<PlatformDemo />);
  fireEvent.click(await screen.findByText("Set laden"));
  await waitFor(() => expect(calls).toContain("POST /platform/demo/tenants/d1/load/step"));
  expect(calls).toContain("POST /platform/demo/tenants/d1/load");
});

it("reset vraagt de naam", async () => {
  render(<PlatformDemo />);
  fireEvent.click(await screen.findByText("Volledig resetten"));
  const go = screen.getByText("Definitief resetten") as HTMLButtonElement;
  expect(go.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Naam ter bevestiging"), { target: { value: "Demo BV" } });
  expect(go.disabled).toBe(false);
  fireEvent.click(go);
  await waitFor(() => expect(calls).toContain("POST /platform/demo/tenants/d1/reset"));
});
