// AI koppelen: toont de MCP-URL en stappen voor Claude en Copilot.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Connect } from "../src/pages/Connect";

afterEach(cleanup);

it("toont de koppel-URL en stappen", () => {
  render(<Connect />);
  expect(screen.getAllByText(/\/mcp/).length).toBeGreaterThan(0);
  expect(screen.getByText("Claude")).toBeTruthy();
  expect(screen.getByText("GitHub Copilot (VS Code)")).toBeTruthy();
});
