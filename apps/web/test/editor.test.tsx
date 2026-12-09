// Editor en weergave: werkbalk zet opmaak om de selectie, weergave laat geen scripts door.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { contentText, Editor, Markdown, toContent } from "../src/components/editor";

afterEach(cleanup);

function Harness({ start }: { start: string }) {
  const [v, setV] = useState(start);
  return <><Editor value={v} onChange={setV} /><output data-testid="v">{v}</output></>;
}

describe("Editor", () => {
  it("maakt de selectie vet", () => {
    render(<Harness start="hallo wereld" />);
    const ta = screen.getByLabelText("Inhoud") as HTMLTextAreaElement;
    ta.setSelectionRange(0, 5);
    fireEvent.click(screen.getByTitle("Vet"));
    expect(screen.getByTestId("v").textContent).toBe("**hallo** wereld");
  });

  it("zet een lijstteken voor elke geselecteerde regel", () => {
    render(<Harness start={"een\ntwee"} />);
    const ta = screen.getByLabelText("Inhoud") as HTMLTextAreaElement;
    ta.setSelectionRange(0, 7);
    fireEvent.click(screen.getByTitle("Opsomming"));
    expect(screen.getByTestId("v").textContent).toBe("- een\n- twee");
  });

  it("toont opmaak en filtert scripts", () => {
    const { container } = render(<Markdown text={"## Kop\n\n**vet** <script>alert(1)</script><img src=x onerror=alert(1)>"} />);
    expect(container.querySelector("h2")?.textContent).toBe("Kop");
    expect(container.querySelector("strong")?.textContent).toBe("vet");
    expect(container.innerHTML).not.toContain("<script");
    expect(container.innerHTML).not.toContain("onerror");
  });

  it("inhoud heen en terug", () => {
    expect(contentText(toContent("# a"))).toBe("# a");
    expect(contentText({ stappen: ["x"] })).toContain('"stappen"');
  });
});

describe("diffLines", async () => {
  const { diffLines } = await import("../src/components/diff");
  it("markeert toegevoegde en verwijderde regels", () => {
    expect(diffLines("a\nb\nc", "a\nx\nc")).toEqual([
      { kind: "same", text: "a" }, { kind: "del", text: "b" }, { kind: "add", text: "x" }, { kind: "same", text: "c" }]);
    expect(diffLines("", "nieuw")).toEqual([{ kind: "add", text: "nieuw" }]);
  });
});
