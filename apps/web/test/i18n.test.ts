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
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

describe("i18n", () => {
  it("elke gemarkeerde tekst heeft een Engelse vertaling", () => {
    const missing: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/(?<![\w.])(?:t|tr|N)\(\s*"((?:[^"\\\n]|\\.)*)"/g)) {
        const key = m[1].replace(/\\"/g, '"');
        if (!(key in EN)) missing.push(`${f.split("/src/")[1]}: ${key}`);
      }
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
    expect(translate("onbekend", "en")).toBe("onbekend");
  });

  it("geen losse tekst in JSX (alles via t())", () => {
    const found: string[] = [];
    for (const f of files.filter((x) => DONE.some((d) => x.endsWith("/src/" + d)))) {
      readFileSync(f, "utf8").split("\n").forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        for (const m of line.matchAll(/>([^<>{}=]*[A-Za-zÀ-ÿ]{3}[^<>{}=]*)</g)) {
          const text = m[1].trim();
          if (text && !/&&|;|\?:/.test(text) && !/^[A-Za-z]{1,4}$/.test(text) && !ALLOWED.has(text)) found.push(`${f.split("/src/")[1]}:${i + 1}: ${text}`);
        }
      });
    }
    expect(found).toEqual([]);
  });
});

// Bestanden die volledig vertaald zijn (de JSX-controle geldt alleen hier); elke vertaal-PR vult dit aan.
const DONE = ["App.tsx", "components/ui.tsx", "components/Bell.tsx", "pages/System.tsx", "pages/Trust.tsx", "pages/Consent.tsx", "pages/Home.tsx"];
// Merknamen en technische termen die in beide talen gelijk zijn.
const ALLOWED = new Set(["nordstyr", "NordStyr", "MCP", "API", "Microsoft", "Claude", "Copilot", "Mistral"]);
