// Capture-adapter 'upload': zet een document om naar Markdown. Stap 1 van documentimport, zonder taalmodel;
// extractie met een taalmodel (stappen, rollen, uitzonderingen) komt als volgende adapter achter dit contract.
import { docxToMarkdown } from "./docx.js";
import { xlsxToText } from "./xlsx.js";
import { extractText, getDocumentProxy } from "unpdf";

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
export type Extracted = { ok: true; text: string } | { ok: false; error: "unsupported" | "empty" | "unreadable" };

const kind = (name: string) => name.toLowerCase().match(/\.(docx|pdf|md|markdown|txt)$/)?.[1];

export async function toMarkdown(name: string, bytes: Uint8Array): Promise<Extracted> {
  const k = kind(name);
  if (!k) return { ok: false, error: "unsupported" };
  let text: string;
  try {
    if (k === "docx") text = docxToMarkdown(bytes);
    else if (k === "pdf") text = (await extractText(await getDocumentProxy(bytes), { mergePages: false })).text
      .map((p) => p.trim()).filter(Boolean).join("\n\n");
    else text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: "unreadable" };
  }
  text = tidy(text);
  return text ? { ok: true, text } : { ok: false, error: "empty" };
}

/** Tekst voor AI uit een document in Richtlijnen & bronnen: alles wat toMarkdown kan, plus csv en xlsx. */
export async function toText(name: string, bytes: Uint8Array): Promise<Extracted> {
  const k = name.toLowerCase().match(/\.(xlsx|csv)$/)?.[1];
  if (!k) return toMarkdown(name, bytes);
  let text: string;
  try {
    text = k === "xlsx" ? xlsxToText(bytes) : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: "unreadable" };
  }
  text = tidy(text);
  return text ? { ok: true, text } : { ok: false, error: "empty" };
}

function tidy(s: string) {
  return s.replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
