// Rooktest van de shell met gemockte login en API, plus de huisstijlregel: kleuren alleen in tokens.css.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

let session: unknown = null;
vi.mock("../src/auth", () => ({
  supabase: {}, signInWithMicrosoft: vi.fn(), signOut: vi.fn(),
  onSession: (cb: (s: unknown) => void) => { cb(session); return () => {}; },
  accessToken: async () => "tk", isPlatformAdmin: async () => false,
}));

const meFor = (admin: boolean) => ({ id: "u", email: "a@b.test", display_name: "Guus", roles: [],
  can: { access_manage: admin, users_manage: admin } });
function mockApi(admin: boolean) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const body = url.endsWith("/v1/me") ? meFor(admin) : url.includes("/v1/nodes") ? [{ id: "n1", title: "Handboek" }] : [];
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }));
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const { App } = await import("../src/App");

describe("App", () => {
  it("trust center is openbaar, zonder inloggen", () => {
    session = null;
    window.history.pushState({}, "", "/trust");
    render(<App />);
    expect(screen.getByRole("heading", { name: "Trust center" })).toBeTruthy();
    expect(screen.getByText("Hosting en subverwerkers")).toBeTruthy();
    window.history.pushState({}, "", "/");
  });

  it("zonder sessie: inlogscherm met Microsoft", () => {
    session = null;
    render(<App />);
    expect(screen.getByRole("button", { name: "Inloggen met Microsoft" })).toBeTruthy();
  });

  it("mobiel: hamburger opent en sluit het menu", async () => {
    session = { access_token: "tk" }; mockApi(true); window.location.hash = "#/library";
    const { container } = render(<App />);
    await screen.findAllByText("Handboek");
    const app = container.querySelector(".app")!;
    expect(app.getAttribute("data-nav")).toBe("closed");
    fireEvent.click(screen.getByRole("button", { name: "Menu openen" }));
    expect(app.getAttribute("data-nav")).toBe("open");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(app.getAttribute("data-nav")).toBe("closed");
  });

  it("hoofdmenu volgt Capture / Govern / Deliver; beheerder ziet Instellingen", async () => {
    session = { access_token: "tk" }; mockApi(true); window.location.hash = "#/library";
    render(<App />);
    expect(await screen.findAllByText("Handboek")).toBeTruthy();
    const nav = within(screen.getByRole("navigation", { name: "Hoofdnavigatie" }));
    for (const g of ["Capture", "Govern", "Deliver"]) expect(nav.getByText(g)).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Instellingen" })).toBeTruthy();
  });

  it("iconenbalk + submenu: Kennisbank valt onder Govern, submenu klapt in en uit", async () => {
    session = { access_token: "tk" }; mockApi(true); window.location.hash = "#/library";
    const { container } = render(<App />);
    const subnav = within(await screen.findByRole("navigation", { name: "Menu Govern" }));
    for (const l of ["Overzicht", "Kennisbank", "Kaart", "Voorstellen"]) expect(subnav.getByRole("link", { name: l })).toBeTruthy();
    expect(subnav.getByRole("link", { name: "Kennisbank" }).getAttribute("aria-current")).toBe("page");
    const rail = within(screen.getByRole("navigation", { name: "Hoofdnavigatie" }));
    expect(rail.queryByRole("link", { name: "Kennisbank" })).toBeNull();
    expect(rail.getByRole("link", { name: "Govern" }).getAttribute("aria-current")).toBe("page");
    // Start is geen menu-item: het logo leidt naar de startpagina.
    expect(rail.getByRole("link", { name: "Start" }).getAttribute("href")).toBe("#/home");
    fireEvent.click(screen.getByRole("button", { name: "Submenu inklappen" }));
    expect(container.querySelector(".nav")!.getAttribute("data-sub")).toBe("closed");
    fireEvent.click(screen.getByRole("button", { name: "Submenu uitklappen" }));
    expect(container.querySelector(".nav")!.getAttribute("data-sub")).toBe("open");
  });

  it("startpagina toont de context-test en een tegel per pijler", async () => {
    session = { access_token: "tk" }; mockApi(false); window.location.hash = "";
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Test de context voor een taak" })).toBeTruthy();
    for (const t of ["Capture", "Govern", "Deliver"]) expect((await screen.findAllByText(t)).length).toBeGreaterThan(1);
  });

  it("instellingen tonen beheer als tabbladen", async () => {
    session = { access_token: "tk" }; mockApi(true); window.location.hash = "#/admin/people";
    render(<App />);
    expect(await screen.findByRole("link", { name: "Mensen & rechten" })).toBeTruthy();
    window.location.hash = "";
  });

  it("gewone gebruiker ziet alleen Systeem onder Instellingen, geen beheer", async () => {
    session = { access_token: "tk" }; mockApi(false); window.location.hash = "#/admin/system";
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Systeem" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Mensen & rechten" })).toBeNull();
    expect(screen.queryByRole("link", { name: "AI-model" })).toBeNull();
  });

  it("Systeem: taal en thema wisselen direct en blijven bewaard", async () => {
    session = { access_token: "tk" }; mockApi(false); window.location.hash = "#/admin/system";
    render(<App />);
    fireEvent.click(await screen.findByRole("radio", { name: "English" }));
    expect(await screen.findByRole("heading", { name: "System" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(JSON.parse(localStorage.getItem("ns-prefs")!)).toMatchObject({ lang: "en", theme: "dark" });
    fireEvent.click(screen.getByRole("radio", { name: "Compact" }));
    expect(document.documentElement.dataset.density).toBe("compact");
  });
});

describe("Huisstijl op één plek", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : [p];
  });
  it("geen kleurwaarden buiten src/theme/tokens.css", () => {
    const offenders = files(join(import.meta.dirname, "../src")).filter((f: string) => !f.endsWith("tokens.css"))
      .filter((f) => /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
