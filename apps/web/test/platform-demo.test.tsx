// Platform > Demo-omgevingen: set laden in stappen met voortgang, reset alleen na naam typen.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const calls: string[] = [];
let steps = 0;
vi.mock("../src/api", () => ({
  api: vi.fn(async (path: string, init?: { method?: string }) => {
    calls.push(`${init?.method ?? "GET"} ${path}`);
    if (path === "/platform/demo") return [{ id: "d1", name: "Demo BV", status: "active", created_at: "2026-12-12", pack: null, version: null, load_status: null, phase: null, finished_at: null, nodes: null }];
    if (path.startsWith("/platform/demo/events")) return [];
    if (path.endsWith("/pack")) return { status: "loading", phase: 1, phase_name: "organisatie", phases: [{ phase: 1, name: "organisatie", done: 0, total: 2 }] };
    if (path.endsWith("/step")) { steps++; return steps < 2 ? { status: "loading", phases: [{ phase: 1, name: "organisatie", done: 1, total: 2 }] } : { status: "ready", phases: [] }; }
    return {};
  }),
}));
import { PlatformDemo } from "../src/pages/PlatformDemo";

afterEach(() => { cleanup(); calls.length = 0; steps = 0; });

it("uploadt een set en roept step aan tot ready", async () => {
  const { container } = render(<PlatformDemo />);
  await screen.findByText("Set laden…");
  const file = new File([JSON.stringify({ format: 1 })], "set.json", { type: "application/json" });
  Object.defineProperty(file, "text", { value: async () => JSON.stringify({ format: 1 }) });
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  await waitFor(() => expect(steps).toBe(2));
  expect(calls).toContain("PUT /platform/demo/d1/pack");
});

it("reset vraagt de naam", async () => {
  render(<PlatformDemo />);
  fireEvent.click(await screen.findByText("Volledig resetten"));
  const go = screen.getByText("Definitief resetten") as HTMLButtonElement;
  expect(go.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Naam ter bevestiging"), { target: { value: "Demo BV" } });
  expect(go.disabled).toBe(false);
  fireEvent.click(go);
  await waitFor(() => expect(calls).toContain("POST /platform/demo/d1/reset"));
});
