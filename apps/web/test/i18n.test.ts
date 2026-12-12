// Vertaalbewaking: elke tekst die via t()/tr()/N() wordt gemarkeerd heeft een Engelse vertaling,
// variabelen ({naam}) komen overeen, en in JSX staat geen losse Nederlandse tekst meer.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EN } from "../src/i18n/en";
import { translate } from "../src/i18n";

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? (f === "i18n" ? [] : walk(p)) : /\.tsx?$/.test(f) ? [p] : [];
});
const files = walk(join(__dirname, "../src"));
const unesc = (k: string) => { try { return JSON.parse(`"${k}"`) as string; } catch { return k; } };
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

describe("i18n", () => {
  it("elke gemarkeerde tekst heeft een Engelse vertaling", () => {
    const missing: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/(?<![\w.])(?:t|tr|N)\(\s*"((?:[^"\\\n]|\\.)*)"/g)) {
        const key = unesc(m[1]);
        if (!(key in EN) && !ALLOWED.has(key)) missing.push(`${f.split("/src/")[1]}: ${key}`);
      }
      // t(voorwaarde ? "a" : "b") en t(x ?? "a"): de letterlijke teksten in de vertaalaanroep.
      for (const m of src.matchAll(/(?<![\w.])t\(([^()\n]*?(?:\?|\?\?)\s*"[^"\n]*"(?:\s*:\s*"[^"\n]*")?)/g)) {
        for (const l of m[1].matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) if (l[1] && !(unesc(l[1]) in EN) && !ALLOWED.has(l[1])) missing.push(`${f.split("/src/")[1]}: ${l[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("letterlijke tekstattributen in vertaalde bestanden hebben een vertaling", () => {
    const missing: string[] = [];
    for (const f of files.filter((x) => DONE.some((d) => x.endsWith("/src/" + d)))) {
      for (const m of readFileSync(f, "utf8").matchAll(/\b(?:label|title|text|empty|placeholder|aria-label)="([^"{]*[A-Za-zÀ-ÿ]{3}[^"{]*)"/g))
        if (!(m[1] in EN) && !ALLOWED.has(m[1]) && !/^[a-z-]+$/.test(m[1])) missing.push(`${f.split("/src/")[1]}: ${m[1]}`);
    }
    expect(missing).toEqual([]);
  });

  it("vertalingen zijn gevuld en gebruiken dezelfde variabelen", () => {
    for (const [nl, en] of Object.entries(EN)) {
      expect(en.trim(), nl).not.toBe("");
      expect(vars(en), nl).toBe(vars(nl));
    }
  });

  it("vult variabelen in beide talen", () => {
    expect(translate("{n} resultaten", "nl", { n: 3 })).toBe("3 resultaten");
    expect(translate("{n} resultaten", "en", { n: 3 })).toBe("3 results");
    expect(translate("zzz onbekende sleutel", "en")).toBe("zzz onbekende sleutel");
  });

  it("geen losse tekst in JSX (alles via t())", () => {
    const found: string[] = [];
    for (const f of files.filter((x) => DONE.some((d) => x.endsWith("/src/" + d)))) {
      readFileSync(f, "utf8").split("\n").forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        for (const m of line.matchAll(/>([^<>{}=]*[A-Za-zÀ-ÿ]{3}[^<>{}=]*)</g)) {
          const text = m[1].trim();
          if (text && !/&&|;|\?:|\?\?|\|\||=>|\[0\]|await |\w\.\w+ \?$/.test(text) && !line.includes("Promise<") && !line.includes("Record<") && !/^[A-Za-z]{1,4}$/.test(text) && !ALLOWED.has(text)) found.push(`${f.split("/src/")[1]}:${i + 1}: ${text}`);
        }
      });
    }
    expect(found).toEqual([]);
  });
});

// Bestanden die volledig vertaald zijn (de JSX-controle geldt alleen hier); elke vertaal-PR vult dit aan.
const DONE = ["pages/Connections.tsx", "pages/Library.tsx", "pages/GovernOverview.tsx", "pages/Proposals.tsx", "pages/FlowEditor.tsx", "components/ItemTable.tsx", "components/editor.tsx", "pages/Capture.tsx", "pages/CaptureOverview.tsx", "pages/ImportReview.tsx", "pages/DrawProcess.tsx", "components/ProcessFlow.tsx", "components/FlowCanvas.tsx", "pages/PeopleRights.tsx", "components/People.tsx", "pages/Agents.tsx", "pages/Users.tsx", "pages/Roles.tsx", "pages/Structure.tsx", "pages/Visibility.tsx", "pages/Audit.tsx", "pages/AiModel.tsx", "pages/Reference.tsx", "pages/Platform.tsx", "pages/PlatformDemo.tsx", "App.tsx", "components/ui.tsx", "components/Bell.tsx", "pages/System.tsx", "pages/Trust.tsx", "pages/Consent.tsx", "pages/Home.tsx", "pages/Connect.tsx", "pages/Deliveries.tsx", "pages/AiExposure.tsx", "pages/DeliverOverview.tsx", "pages/SecondBrain.tsx"];
// Merknamen en technische termen die in beide talen gelijk zijn.
const ALLOWED = new Set(["nordstyr", "NordStyr", "MCP", "API", "Microsoft", "Claude", "Copilot", "Mistral", "https://…", "Ctrl+Z", "Ctrl+Shift+Z", "Ctrl+C", "Ctrl+V", "draft", "https://..."]);
