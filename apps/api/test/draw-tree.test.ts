// Getekend proces -> importboom: volgorde, takken, geen kringen, onbekende doelen gerepareerd.
import { describe, expect, it } from "vitest";
import { DrawSchema, drawnToTree, treeStats } from "../src/capture/tree.js";

describe("getekend proces", () => {
  it("wordt een boom met proces, taken en beslispunt", () => {
    const d = DrawSchema.parse({ title: " Retour ", items: [
      { key: "new:1", title: "Aanmelden", kind: "task" },
      { key: "new:2", title: "Akkoord?", kind: "decision", branches: [
        { label: "Ja", kind: "node", target: "new:3" }, { label: "Ja", kind: "node", target: "weg" }, { label: "Nee", kind: "end", end_label: "Afgewezen" }] },
      { key: "new:3", title: "Verwerken", kind: "task", depends_on: ["new:1", "new:4", "new:3"] },
      { key: "new:4", title: "Afronden", kind: "task" }] });
    const t = drawnToTree(d);
    expect(t.nodes).toHaveLength(1);
    expect(t.nodes[0].title).toBe("Retour");
    const k = t.nodes[0].children!;
    expect(k.map((x) => x.title)).toEqual(["Aanmelden", "Akkoord?", "Verwerken", "Afronden"]);
    expect(k[1].branches).toEqual([{ label: "Ja", kind: "node", target: "new:3" }, { label: "Ja (2)", kind: "next" },
      { label: "Nee", kind: "end", end_label: "Afgewezen" }]);
    expect(k[2].depends_on).toEqual(["new:1"]);   // alleen eerdere onderdelen
    expect(treeStats(t)).toMatchObject({ tasks: 3, decisions: 1 });
  });
  it("weigert een leeg proces", () => {
    expect(DrawSchema.safeParse({ title: "x", items: [] }).success).toBe(false);
  });
});
