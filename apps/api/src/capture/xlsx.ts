// Excel (.xlsx) naar tekst zonder externe parser: per werkblad een kop en per rij de celwaarden met " | ".
// Genoeg om AI de inhoud te laten lezen (tabellen, lijsten); formules en opmaak vallen weg, waarden blijven.
import { strFromU8, unzipSync } from "fflate";

const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10))).replace(/&amp;/g, "&");
const texts = (xml: string) => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1])).join("");

export function xlsxToText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: (f) => f.name === "xl/sharedStrings.xml" || f.name === "xl/workbook.xml"
    || f.name === "xl/_rels/workbook.xml.rels" || /^xl\/worksheets\/sheet\d+\.xml$/.test(f.name) });
  const shared = files["xl/sharedStrings.xml"]
    ? [...strFromU8(files["xl/sharedStrings.xml"]).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1])) : [];
  // Werkbladnamen in volgorde van de werkmap, via de relaties naar het juiste bestand.
  const rels = new Map([...strFromU8(files["xl/_rels/workbook.xml.rels"] ?? new Uint8Array())
    .matchAll(/<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"/g)].map((m) => [m[1], m[2].replace(/^\/?(xl\/)?/, "xl/")]));
  const sheets = [...strFromU8(files["xl/workbook.xml"] ?? new Uint8Array())
    .matchAll(/<sheet\b[^>]*\bname="([^"]*)"[^>]*\br:id="([^"]+)"/g)].map((m) => ({ name: decode(m[1]), file: rels.get(m[2]) }));
  const list = sheets.length ? sheets : Object.keys(files).filter((f) => f.includes("worksheets/")).sort().map((file, i) => ({ name: `Blad ${i + 1}`, file }));
  const out: string[] = [];
  for (const { name, file } of list) {
    const xml = file && files[file] ? strFromU8(files[file]) : "";
    const rows: string[] = [];
    for (const [, row] of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const [, attrs, body] of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const t = attrs.match(/\bt="([^"]+)"/)?.[1];
        const v = body?.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        const val = t === "s" ? shared[Number(v)] ?? "" : t === "inlineStr" ? texts(body ?? "") : v != null ? decode(v) : "";
        cells.push(val.replace(/\s+/g, " ").trim());
      }
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      if (cells.some(Boolean)) rows.push(cells.join(" | "));
    }
    if (rows.length) out.push(`## ${name}`, ...rows, "");
  }
  return out.join("\n");
}
