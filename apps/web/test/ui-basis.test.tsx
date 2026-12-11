// Gedeelde basiscomponenten: PageHead, Tabs, DataTable.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DataTable, PageHead, StatusPill, Tabs } from "../src/components/ui";

afterEach(cleanup);

it("PageHead toont titel, tekst, teller en acties", () => {
  render(<PageHead title="Kennisbank" text="Alles goedgekeurd" count={3} actions={<button>Nieuw</button>} />);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Kennisbank");
  expect(screen.getByText("3")).toBeTruthy();
  expect(screen.getByText("Alles goedgekeurd")).toBeTruthy();
  expect(screen.getByText("Nieuw")).toBeTruthy();
});

it("Tabs markeert de actieve tab en meldt selectie", () => {
  const onSelect = vi.fn();
  render(<Tabs tabs={[{ key: "a", label: "Inhoud" }, { key: "b", label: "Versies", count: 2 }, { key: "c", label: "Link", href: "#/x" }]} active="a" onSelect={onSelect} />);
  expect(screen.getByText("Inhoud").getAttribute("aria-current")).toBe("page");
  fireEvent.click(screen.getByText("Versies"));
  expect(onSelect).toHaveBeenCalledWith("b");
  expect(screen.getByText("Link").getAttribute("href")).toBe("#/x");
});

type R = { id: string; naam: string; status: "ok" | "warn" };
const rows: R[] = [{ id: "1", naam: "Inkoop", status: "ok" }, { id: "2", naam: "Klachten", status: "warn" }, { id: "3", naam: "Onboarding", status: "ok" }];

it("DataTable zoekt, filtert, telt en toont het ⋯-menu", () => {
  const del = vi.fn();
  render(<DataTable rows={rows} rowKey={(r) => r.id} searchText={(r) => r.naam}
    columns={[{ key: "n", header: "Naam", render: (r) => r.naam }, { key: "s", header: "Status", render: (r) => <StatusPill tone={r.status}>{r.status}</StatusPill> }]}
    filters={[{ key: "warn", label: "Aandacht", test: (r) => r.status === "warn" }]}
    rowActions={(r) => [{ label: "Verwijderen", danger: true, onClick: () => del(r.id) }]} />);
  expect(screen.getByRole("status").textContent).toBe("3 resultaten");
  fireEvent.change(screen.getByLabelText(/Zoek in/), { target: { value: "inkoop" } });
  expect(screen.getByRole("status").textContent).toBe("1 van 3");
  expect(screen.queryByText("Klachten")).toBeNull();
  fireEvent.change(screen.getByLabelText(/Zoek in/), { target: { value: "" } });
  fireEvent.click(screen.getByText("Aandacht"));
  expect(screen.getByText("Klachten")).toBeTruthy();
  expect(screen.queryByText("Inkoop")).toBeNull();
  expect(document.querySelector(".pill.tone-warn")).toBeTruthy();
  fireEvent.click(screen.getAllByRole("menuitem", { hidden: true })[0]);
  expect(del).toHaveBeenCalledWith("2");
  fireEvent.change(screen.getByLabelText(/Zoek in/), { target: { value: "zzz" } });
  expect(screen.getByText("Niets gevonden.")).toBeTruthy();
});
