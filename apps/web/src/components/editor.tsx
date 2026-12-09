// Pagina-inhoud: Markdown (goed leesbaar voor mensen én voor de AI via MCP). Opslag als { format: "markdown", text }.
import DOMPurify from "dompurify";
import { marked } from "marked";
import { useRef, useState } from "react";

export type Content = Record<string, unknown> | null | undefined;

/** Tekst uit opgeslagen inhoud; oudere inhoud zonder `text` wordt als JSON getoond. */
export const contentText = (c: Content) =>
  c == null ? "" : typeof c.text === "string" ? c.text : "```json\n" + JSON.stringify(c, null, 2) + "\n```";
export const toContent = (text: string) => ({ format: "markdown", text });

export function Markdown({ text }: { text: string }) {
  const html = DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true, breaks: true }));
  return <div className="md read" dangerouslySetInnerHTML={{ __html: html }} />;
}

type Wrap = { label: string; title: string; before: string; after?: string; line?: boolean };
const TOOLS: Wrap[] = [
  { label: "Kop", title: "Kop", before: "## ", line: true },
  { label: "B", title: "Vet", before: "**", after: "**" },
  { label: "I", title: "Cursief", before: "_", after: "_" },
  { label: "• Lijst", title: "Opsomming", before: "- ", line: true },
  { label: "1. Lijst", title: "Genummerde lijst", before: "1. ", line: true },
  { label: "Citaat", title: "Citaat", before: "> ", line: true },
  { label: "Link", title: "Link", before: "[", after: "](https://)" },
];

/** Editor met werkbalk en voorbeeld. Werkbalk zet opmaak om de selectie (of aan het begin van elke geselecteerde regel). */
export function Editor({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);
  const apply = (t: Wrap) => {
    const el = ref.current; if (!el) return;
    const { selectionStart: s, selectionEnd: e } = el;
    let next: string, cursor: number;
    if (t.line) {
      const from = value.lastIndexOf("\n", s - 1) + 1;
      const block = value.slice(from, e).split("\n").map((l) => t.before + l).join("\n");
      next = value.slice(0, from) + block + value.slice(e); cursor = from + block.length;
    } else {
      const sel = value.slice(s, e) || t.title.toLowerCase();
      next = value.slice(0, s) + t.before + sel + (t.after ?? "") + value.slice(e); cursor = s + t.before.length + sel.length;
    }
    onChange(next);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(cursor, cursor); });
  };
  return (
    <div className="editor">
      <div className="row toolbar" role="toolbar" aria-label="Opmaak">
        {TOOLS.map((t) => <button key={t.title} type="button" className="btn btn-sm btn-quiet" title={t.title} disabled={preview}
          onClick={() => apply(t)}>{t.label}</button>)}
        <span className="spacer" />
        <button type="button" className="btn btn-sm btn-quiet" aria-pressed={preview} onClick={() => setPreview(!preview)}>
          {preview ? "Schrijven" : "Voorbeeld"}</button>
      </div>
      {preview ? <div className="card"><Markdown text={value || "_Nog leeg._"} /></div>
        : <textarea ref={ref} className="input editor-text" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Inhoud" />}
    </div>
  );
}
