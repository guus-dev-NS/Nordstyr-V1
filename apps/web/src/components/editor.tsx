// Pagina-inhoud: Markdown (goed leesbaar voor mensen én voor de AI via MCP). Opslag als { format: "markdown", text }.
import DOMPurify from "dompurify";
import { marked } from "marked";
import { useRef, useState } from "react";
import { N, useT } from "../i18n";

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
  { label: N("Kop"), title: N("Kop"), before: "## ", line: true },
  { label: "B", title: N("Vet"), before: "**", after: "**" },
  { label: "I", title: N("Cursief"), before: "_", after: "_" },
  { label: N("• Lijst"), title: N("Opsomming"), before: "- ", line: true },
  { label: N("1. Lijst"), title: N("Genummerde lijst"), before: "1. ", line: true },
  { label: N("Citaat"), title: N("Citaat"), before: "> ", line: true },
  { label: N("Link"), title: N("Link"), before: "[", after: "](https://)" },
];

/** Editor met werkbalk en voorbeeld. Werkbalk zet opmaak om de selectie (of aan het begin van elke geselecteerde regel). */
export function Editor({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);
  const apply = (w: Wrap) => {
    const el = ref.current; if (!el) return;
    const { selectionStart: s, selectionEnd: e } = el;
    let next: string, cursor: number;
    if (w.line) {
      const from = value.lastIndexOf("\n", s - 1) + 1;
      const block = value.slice(from, e).split("\n").map((l) => w.before + l).join("\n");
      next = value.slice(0, from) + block + value.slice(e); cursor = from + block.length;
    } else {
      const sel = value.slice(s, e) || t(w.title).toLowerCase();
      next = value.slice(0, s) + w.before + sel + (w.after ?? "") + value.slice(e); cursor = s + w.before.length + sel.length;
    }
    onChange(next);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(cursor, cursor); });
  };
  return (
    <div className="editor">
      <div className="row toolbar" role="toolbar" aria-label={t("Opmaak")}>
        {TOOLS.map((w) => <button key={w.title} type="button" className="btn btn-sm btn-quiet" title={t(w.title)} disabled={preview}
          onClick={() => apply(w)}>{t(w.label)}</button>)}
        <span className="spacer" />
        <button type="button" className="btn btn-sm btn-quiet" aria-pressed={preview} onClick={() => setPreview(!preview)}>
          {preview ? t("Schrijven") : t("Voorbeeld")}</button>
      </div>
      {preview ? <div className="card"><Markdown text={value || `_${t("Nog leeg.")}_`} /></div>
        : <textarea ref={ref} className="input editor-text" value={value} onChange={(e) => onChange(e.target.value)} aria-label={t("Inhoud")} />}
    </div>
  );
}
