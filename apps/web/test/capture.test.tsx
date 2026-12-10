// Capture: document importeren stuurt een bestand naar de gekozen pagina en linkt naar het voorstel.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("../src/auth", () => ({ accessToken: async () => "tk" }));
const { Capture } = await import("../src/pages/Capture");
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("importeert een document als voorstel, met modelkeuze", async () => {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body });
    const body = url.endsWith("/contributable-nodes") ? [{ id: "n1", title: "Retourbeleid" }]
      : url.endsWith("/import-options") ? { model: "Mistral mistral-medium-latest", max_bytes: 1 } : { version: 3, status: "proposed" };
    return new Response(JSON.stringify(body), { status: url.endsWith("/import") ? 201 : 200 });
  }));
  render(<Capture />);
  await screen.findByRole("option", { name: "Retourbeleid" });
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
