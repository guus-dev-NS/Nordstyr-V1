import { describe, expect, it } from "vitest";
import { captureTemplate } from "../src/captureTemplate";

const m = { module: "x", levels: [
  { position: 1, name: "Beleid", children: [], has_flow: false, org_wide: true },
  { position: 2, name: "Afdeling", children: [3], has_flow: false, org_wide: false },
  { position: 3, name: "Werkstroom", children: [4], has_flow: false, org_wide: false },
  { position: 4, name: "Opdracht", children: [], has_flow: true, org_wide: false }] };

describe("captureTemplate", () => {
  it("gebruikt laagnamen uit de methodiek", () => {
    const t = captureTemplate(m);
    expect(t).toContain("werkstroom");
    expect(t).toContain("## Opdrachten");
    expect(t).not.toContain("## Taken");
  });
  it("werkt ook zonder methodiek", () => {
    expect(captureTemplate(null)).toContain("## Taken");
  });
});
