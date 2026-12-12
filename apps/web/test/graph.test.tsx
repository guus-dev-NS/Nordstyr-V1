// Kennisbol: graafcontract (mockbron) en de pagina. De renderer wordt gemockt (jsdom heeft geen canvas).
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { buildMockGraph, mockSource } from "../src/graph/mock";
import { SecondBrain } from "../src/pages/SecondBrain";

vi.mock("../src/graph/sphere/SphereRenderer", () => ({ default: ({ data, highlight }: { data: { nodes: unknown[] }; highlight: string[] | null }) =>
  <div data-testid="renderer" data-n={data.nodes.length} data-hl={highlight?.length ?? 0} /> }));
afterEach(cleanup);

it("contract: verbanden verwijzen naar bestaande knopen, anonieme knopen hebben geen titel", () => {
  const g = buildMockGraph(); const ids = new Set(g.nodes.map((n) => n.id));
  expect(ids.size).toBe(g.nodes.length);
  for (const e of g.edges) { expect(ids.has(e.from)).toBe(true); expect(ids.has(e.to)).toBe(true); }
  const hidden = g.nodes.filter((n) => n.kind === "hidden");
  expect(hidden.length).toBeGreaterThan(0);
  for (const h of hidden) { expect(h.title).toBeNull(); expect(h.department).toBeNull(); }
});

it("antwoord gebruikt alleen zichtbare, bestaande knopen en bronnen zijn een deelverzameling", async () => {
  const g = buildMockGraph(); const by = new Map(g.nodes.map((n) => [n.id, n]));
  for (const q of mockSource.suggestions()) {
    const a = (await mockSource.ask(q))!;
    for (const id of a.used) { expect(by.get(id)?.title).toBeTruthy(); }
    for (const id of a.sources) expect(a.used).toContain(id);
  }
  expect(await mockSource.ask("zzz")).toBeNull();
});

it("pagina: vraag laat het pad oplichten en toont antwoordkaart met bronnen", async () => {
  render(<SecondBrain />);
  await waitFor(() => expect(screen.getByTestId("renderer").getAttribute("data-n")).not.toBe("0"));
  expect(screen.getByTestId("renderer").getAttribute("data-hl")).toBe("0");
  fireEvent.click(screen.getByText("Hoe bestel ik bij een nieuwe leverancier?"));
  await waitFor(() => expect(Number(screen.getByTestId("renderer").getAttribute("data-hl"))).toBeGreaterThan(5));
  await waitFor(() => expect(screen.getByText("Een nieuwe leverancier bestellen")).toBeTruthy(), { timeout: 4000 });
  expect(screen.getByText(/1 bron valt buiten jouw rechten/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Sluiten"));
  expect(screen.getByTestId("renderer").getAttribute("data-hl")).toBe("0");
});

it("pagina: onbekende vraag geeft een nette melding", async () => {
  render(<SecondBrain />);
  fireEvent.change(screen.getByLabelText("Vraag"), { target: { value: "xyz" } });
  fireEvent.submit(screen.getByLabelText("Vraag").closest("form")!);
  await waitFor(() => expect(screen.getByText("Deze vraag zit niet in de demo")).toBeTruthy());
});
