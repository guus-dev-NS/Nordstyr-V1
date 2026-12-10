// Word (.docx) naar Markdown zonder DOM of Node-specifieke trucs, zodat het ook op Deno/Edge draait.
// Ondersteunt koppen (via stijlnaam), lijsten, vet/cursief, tabellen en regeleinden; de rest wordt platte tekst.
import { strFromU8, unzipSync } from "fflate";

const want = new Set(["word/document.xml", "word/styles.xml"]);
const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10))).replace(/&amp;/g, "&");
const on = (rPr: string, tag: string) => {
  const m = rPr.match(new RegExp(`<w:${tag}(?: w:val="([^"]*)")?\\s*/>`));
  return !!m && !["0", "false", "none"].includes(m[1] ?? "");
};

export function docxToMarkdown(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: (f) => want.has(f.name) });
  const doc = files["word/document.xml"];
  if (!doc) throw new Error("geen word/document.xml");
  const headingOf = headingLevels(files["word/styles.xml"] ? strFromU8(files["word/styles.xml"]) : "");
  const body = strFromU8(doc).match(/<w:body>([\s\S]*)<\/w:body>/)?.[1] ?? "";
  const out: string[] = [];
  for (const [block] of body.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*\/>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/g)) {
    if (block.startsWith("<w:tbl>")) { out.push(table(block)); continue; }
    const text = runs(block).trim();
    if (!text) continue;
    const style = block.match(/<w:pStyle w:val="([^"]+)"/)?.[1] ?? "";
    const level = headingOf.get(style);
    const list = block.match(/<w:numPr>[\s\S]*?<w:ilvl w:val="(\d+)"/);
    if (level) out.push(`${"#".repeat(level)} ${text.replace(/\*\*/g, "")}`);
    else if (list || /<w:numPr>/.test(block)) out.push(`${"  ".repeat(Number(list?.[1] ?? 0))}- ${text}`);
    else out.push(text);
  }
  // Opeenvolgende lijstitems horen in één lijst: geen lege regel ertussen.
  return out.reduce((acc, line, i) => acc + (i === 0 ? "" : /^\s*- /.test(line) && /^\s*- /.test(out[i - 1]) ? "\n" : "\n\n") + line, "");
}

// Stijl-id (taalafhankelijk, bv. "Kop1") naar kopniveau via de stijlnaam ("heading 1", "Title").
function headingLevels(styles: string) {
  const map = new Map<string, number>();
  for (const [, id, inner] of styles.matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const name = inner.match(/<w:name w:val="([^"]+)"/)?.[1]?.toLowerCase() ?? "";
    const n = name === "title" ? 1 : Number(name.match(/^heading (\d)$/)?.[1] ?? 0);
    if (n) map.set(id, Math.min(n, 6));
  }
  for (let n = 1; n <= 6; n++) if (!map.has(`Heading${n}`)) map.set(`Heading${n}`, n);
  return map;
}

function runs(p: string) {
  let s = "";
  for (const [, r] of p.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)) {
    const rPr = r.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] ?? "";
    let t = "";
    for (const [tok, txt] of r.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:(?:tab|br|cr)\b[^>]*\/>/g))
      t += txt !== undefined ? decode(txt) : tok.startsWith("<w:tab") ? "\t" : "\n";
    if (!t.trim()) { s += t; continue; }
    const lead = t.match(/^\s*/)![0], tail = t.match(/\s*$/)![0], core = t.trim();
    const b = on(rPr, "b"), i = on(rPr, "i");
    s += lead + (b ? "**" : "") + (i ? "*" : "") + core + (i ? "*" : "") + (b ? "**" : "") + tail;
  }
  return s.replace(/\*\*(\s*)\*\*/g, "$1");   // aangrenzende vette stukken samenvoegen
}

function table(tbl: string) {
  const rows = [...tbl.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)].map(([, tr]) =>
    [...tr.matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)].map(([, tc]) =>
      [...tc.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)].map(([p]) => runs(p).trim()).filter(Boolean).join(" ")
        .replace(/\|/g, "\\|").replace(/\n/g, " ")));
  if (!rows.length) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, k) => r[k] ?? "").join(" | ")} |`;
  return [line(rows[0]), `|${" --- |".repeat(width)}`, ...rows.slice(1).map(line)].join("\n");
}
