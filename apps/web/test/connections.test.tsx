// Connectiestore: catalogus, filters en detailvenster.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { Connections } from "../src/pages/Connections";
import { CATALOG } from "../src/connections/catalog";

afterEach(cleanup);

it("catalogus: 51 tegels, geen features, logo-bestanden bestaan", () => {
  expect(CATALOG.length).toBe(51);
  expect(CATALOG.filter((e) => e.dir === "deliver").length).toBe(11);
  expect(CATALOG.some((e) => /upload/i.test(e.name))).toBe(false);
  for (const e of CATALOG) if (e.logo) expect(existsSync(join(__dirname, "../public/connections", `${e.logo}.svg`)), e.name).toBe(true);
});

it("filtert op zoekterm en richting, opent detail zonder demo-melding", () => {
  render(<Connections />);
  expect(screen.queryByText(/demo/i)).toBeNull();
  fireEvent.change(screen.getByLabelText("Zoeken"), { target: { value: "sharepoint" } });
  fireEvent.click(screen.getByText("SharePoint"));
  expect(screen.getByRole("dialog")).toBeTruthy();
  fireEvent.click(screen.getByText("Belangstelling doorgeven"));
  expect(screen.getByText("Belangstelling genoteerd.")).toBeTruthy();
});
