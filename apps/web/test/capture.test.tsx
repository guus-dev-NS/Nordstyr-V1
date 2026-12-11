// Capture: document importeren stuurt een bestand naar de gekozen pagina en linkt naar het voorstel.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { isMethodology, methodologyResponse } from "./methodology";
vi.mock("../src/auth", () => ({ accessToken: async () => "tk" }));
const { Capture } = await import("../src/pages/Capture");
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("importeert een document als voorstel, met modelkeuze", async () => {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (isMethodology(url)) return methodologyResponse();
    calls.push({ url, body: init?.body });
    const body = url.endsWith("/contributable-nodes") ? [{ id: "n1", title: "Retourbeleid", position: 3, path: ["Klantenservice"] },
      { id: "k1", title: "Klantenservice", position: 2, path: [] }]
      : url.endsWith("/import-options") ? { model: "Mistral mistral-medium-latest", max_bytes: 1 } : { version: 3, status: "proposed" };
    return new Response(JSON.stringify(body), { status: url.endsWith("/import") ? 201 : 200 });
  }));
  render(<Capture />);
  fireEvent.click(await screen.findByRole("button", { name: /Document importeren/ }));
  await screen.findByRole("option", { name: "Klantenservice" });
  expect(screen.queryByRole("option", { name: /Retourbeleid/ })).toBeNull();   // splitsen: alleen afdelingen
  fireEvent.click(screen.getByRole("radio", { name: /Bestaande pagina aanvullen/ }));
  await screen.findByRole("option", { name: "Klantenservice › Retourbeleid" });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "n1" } });
  expect(await screen.findByText(/Structureren met Mistral/)).toBeTruthy();
  const input = document.querySelector("input[type=file]")!;
  Object.defineProperty(input, "files", { value: [new File(["# a"], "a.md")] });
  fireEvent.change(input);
  expect((screen.getByRole("button", { name: "Importeren" }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.submit(input.closest("form")!);   // jsdom valideert bestandsvelden niet echt
  const link = await screen.findByRole("link", { name: "Bekijk het voorstel" });
  expect(link.getAttribute("href")).toBe("#/proposals/n1/3");
  const upload = calls.find((c) => c.url.endsWith("/v1/library/nodes/n1/import"))!;
  expect((upload.body as FormData).get("structure")).toBe("1");
});

it("nieuw proces: kiest een afdeling en maakt een importvoorstel met boom", async () => {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (isMethodology(url)) return methodologyResponse();
    calls.push({ url, body: init?.body });
    const body = url.endsWith("/contributable-nodes") ? [{ id: "k1", title: "Finance", position: 2, path: [] }]
      : url.endsWith("/import-options") ? { model: "Mistral m", max_bytes: 1 } : { id: "ip1", tasks: 10, decisions: 3, steps: 3 };
    return new Response(JSON.stringify(body), { status: url.endsWith("/import") ? 201 : 200 });
  }));
  render(<Capture />);
  fireEvent.click(await screen.findByRole("button", { name: /Document importeren/ }));
  await screen.findByRole("option", { name: "Finance" });
  expect(screen.getByText("In welke afdeling?")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "k1" } });
  const input = document.querySelector("input[type=file]")!;
  Object.defineProperty(input, "files", { value: [new File(["# a"], "inkoop.md")] });
  fireEvent.change(input);
  fireEvent.submit(input.closest("form")!);
  const link = await screen.findByRole("link", { name: "Bekijk het voorstel" });
  expect(link.getAttribute("href")).toBe("#/proposals/import/ip1");
  expect(screen.getByText(/10 taken, 3 beslispunten, 3 stappen/)).toBeTruthy();
  expect((calls.find((c) => c.url.endsWith("/v1/library/nodes/k1/import"))!.body as FormData).get("mode")).toBe("tree");
});
