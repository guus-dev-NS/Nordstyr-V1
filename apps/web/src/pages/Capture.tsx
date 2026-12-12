// Capture: kennis vastleggen. Zelf schrijven in de kennisbank, of een document importeren als voorstel.
import { useState } from "react";
import { api, type Item } from "../api";
import { Card, ErrorNote, Field } from "../components/ui";
import { N, fmtDateNum, useT } from "../i18n";
import { useApi } from "../useApi";
import { captureTemplate } from "../captureTemplate";
import { childOf, levelName, plural, topLevel, useMethodology } from "../methodology";

type Options = { model: string | null; max_bytes: number };
type Recent = { id: string; title: string; parent_title: string; file_name: string | null; status: string; created_at: string };
const statusPill: Record<string, { label: string; tone: "ok" | "warn" | "bad" | "neutral" }> = {
  proposed: { label: N("Wacht op eigenaar"), tone: "warn" }, applied: { label: N("Goedgekeurd"), tone: "ok" },
  rejected: { label: N("Afgewezen"), tone: "bad" },
};
const errors: Record<string, string> = {
  unsupported: N("Dit bestandstype wordt niet ondersteund. Gebruik Word (.docx), PDF, Markdown of tekst."),
  empty: N("Er staat geen leesbare tekst in dit bestand."), unreadable: N("Dit bestand kon niet gelezen worden."),
  too_large: N("Het bestand is te groot."),
  no_model: N("Er is geen taalmodel beschikbaar om het document te splitsen. Kies onder Instellingen > AI-model een model, of zet het splitsen uit."),
  model_failed: N("Het taalmodel kon dit document niet splitsen. Probeer het opnieuw of importeer zonder splitsen."),
  level: N("Importeren kan niet op dit onderdeel. Kies een andere afdeling of pagina."),
};

export function Capture() {
  const t = useT();
  const meth = useMethodology().data;
  const targets = useApi<(Item & { path?: string[] })[]>("/v1/library/contributable-nodes");
  const options = useApi<Options>("/v1/library/import-options");
  const [method, setMethod] = useState<"import" | "template" | null>(null);
  const [copied, setCopied] = useState(false);
  const template = captureTemplate(meth);
  const copy = () => navigator.clipboard?.writeText(template).then(() => setCopied(true));
  const download = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([template], { type: "text/markdown" })); a.download = "nordstyr-vastlegsjabloon.md"; a.click(); URL.revokeObjectURL(a.href); };
  const [node, setNode] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [structure, setStructure] = useState(true);
  const [split, setSplit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [done, setDone] = useState<{ href: string; title: string; detail?: string } | null>(null);
  // Splitsen = een heel proces in een afdeling (alleen afdelingen). Anders: aanvullen op een bestaande pagina, met pad.
  const tree = !!options.data?.model && split;
  const top = topLevel(meth);
  const proc = top === undefined ? undefined : childOf(meth, top);          // laag die een import aanmaakt
  const task = proc === undefined ? undefined : childOf(meth, proc);
  const step = task === undefined ? undefined : childOf(meth, task);
  const lc = (p?: number) => (p === undefined ? "" : levelName(meth, p).toLowerCase());
  const kasten = targets.data?.filter((t) => t.position === topLevel(meth)) ?? [];
  const pages = (targets.data ?? []).map((t) => ({ ...t, label: [...(t.path ?? []), t.title].join(" › ") }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const choices = tree ? kasten.map((t) => ({ ...t, label: t.title })) : pages;
  const pick = (v: boolean) => { setSplit(v); setNode(""); };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!node || !file) return;
    const form = new FormData();
    form.append("file", file);
    form.append("structure", structure ? "1" : "0");
    if (tree) form.append("mode", "tree");
    setBusy(true); setError(null); setDone(null);
    const title = targets.data?.find((t) => t.id === node)?.title ?? "";
    try {
      const r = await api<{ id: string; tasks: number; decisions: number; steps: number; version: number }>(`/v1/library/nodes/${node}/import`, { method: "POST", body: form });
      if (tree) {
        setDone({ href: `#/proposals/import/${r.id}`, title, detail: t("{tasks} {taskName}, {decisions} beslispunten, {steps} {stepName}", { tasks: r.tasks, taskName: task === undefined ? t("onderdelen") : plural(lc(task)), decisions: r.decisions, steps: r.steps, stepName: step === undefined ? t("onderdelen") : plural(lc(step)) }) });
      } else {
        setDone({ href: `#/proposals/${node}/${r.version}`, title });
      }
      setFile(null); (e.target as HTMLFormElement).reset();
    } catch (err) {
      setError(new Error(t(errors[(err as Error).message] ?? (err as Error).message)));
    } finally { setBusy(false); }
  }

  const model = options.data?.model;
  const recent = useApi<Recent[]>("/v1/library/import-proposals?status=all");
  const noTargets = targets.data && targets.data.length === 0;
  const steps = [tree ? t("Kies de afdeling") : t("Kies de pagina"), t("Kies het bestand")];
  const stepNo = !node ? 1 : !file ? 2 : 3;
  return (
    <div className="stack">
      <div className="head"><div><h1>{t("Kennis vastleggen")}</h1>
        <p className="muted">{t("Kies hoe je kennis aanlevert. Alles wordt een voorstel dat de eigenaar beoordeelt voordat het naar je AI-toepassingen gaat.")}</p></div></div>
      {method === null && <div className="methods">
        <button type="button" className="method" onClick={() => setMethod("import")}>
          <span className="method-ico" aria-hidden="true">⇪</span><strong>{t("Document importeren")}</strong>
          <span className="muted">{t("Word, PDF, Markdown of tekst. Nordstyr splitst het in {parts}.", { parts: [proc, task, step].filter((x) => x !== undefined).map((x) => plural(lc(x))).join(", ") })}</span></button>
        <button type="button" className="method" onClick={() => setMethod("template")}>
          <span className="method-ico" aria-hidden="true">❝</span><strong>{t("Sjabloon voor je AI")}</strong>
          <span className="muted">{t("Neem een sjabloon mee naar je eigen AI. Die interviewt je, vult het in, en je importeert het resultaat als voorstel.")}</span></button>
        <a className="method" href="#/library">
          <span className="method-ico" aria-hidden="true">✎</span><strong>{t("Zelf schrijven")}</strong>
          <span className="muted">{t("Maak een pagina in de kennisbank en schrijf de kennis direct uit.")}</span></a>
        <a className="method desk-only" href="#/import/teken">
          <span className="method-ico" aria-hidden="true">⌘</span><strong>{t("Proces tekenen")}</strong>
          <span className="muted">{t("Teken taken, beslispunten en takken. Alleen op desktop.")}</span></a>
      </div>}
      {method === "template" && <Card title={t("Sjabloon voor je AI")}>
        <p className="muted">{t("Kopieer dit in een AI naar keuze (bijvoorbeeld Claude of ChatGPT). Die stelt je vragen om het proces in kaart te brengen en vult het sjabloon. Sla het resultaat op als .md of .txt en importeer het via \"Document importeren\". Het wordt een voorstel; niets gaat live zonder goedkeuring.")}</p>
        <div className="row"><button type="button" className="btn btn-primary" onClick={copy}>{copied ? t("Gekopieerd") : t("Kopieer")}</button>
          <button type="button" className="btn" onClick={download}>{t("Download als .md")}</button>
          <button type="button" className="btn" onClick={() => setMethod("import")}>{t("Naar importeren")}</button>
          <button type="button" className="btn" onClick={() => setMethod(null)}>{t("Terug")}</button></div>
        <textarea readOnly aria-label={t("Vastlegsjabloon")} value={template} rows={18} style={{ width: "100%", fontFamily: "monospace" }} />
      </Card>}
      {method === "import" && <Card>
        <div className="stepbar" aria-label={t("Voortgang")}>{steps.map((s, i) => <span key={s} className="stepdot" data-state={i + 1 < stepNo ? "done" : i + 1 === stepNo ? "now" : undefined}>{i + 1}. {s}</span>)}</div>
        <ErrorNote error={targets.error ?? error} />
        {noTargets
          ? <p className="muted">{t("Je hebt nog geen plek waarop je mag bijdragen. Vraag een eigenaar om bijdragerecht, of maak eerst een pagina in de kennisbank.")}</p>
          : <form className="stack import-form" onSubmit={submit}>
            {model && <div className="seg" role="radiogroup" aria-label={t("Wat wil je importeren?")}>
              <label className="seg-opt" data-on={split || undefined}><input type="radio" name="mode" checked={split} onChange={() => pick(true)} />
                <strong>{t("Nieuw {name}", { name: lc(proc) || t("onderdeel") })}</strong><span className="muted">{t("met schema, gesplitst door {model}", { model })}</span></label>
              <label className="seg-opt" data-on={!split || undefined}><input type="radio" name="mode" checked={!split} onChange={() => pick(false)} />
                <strong>{t("Bestaande pagina aanvullen")}</strong><span className="muted">{t("tekst komt als voorstel op die pagina")}</span></label>
            </div>}
            <Field label={tree ? t("In welke afdeling?") : t("Welke pagina?")}>
              <select className="input" value={node} onChange={(e) => setNode(e.target.value)} required>
                <option value="">{tree ? t("Kies een afdeling") : t("Kies een pagina")}</option>
                {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </Field>
            {tree && kasten.length === 0 && targets.data && <p className="muted">{t("Je mag nog in geen enkele afdeling bijdragen. Vraag de eigenaar van een afdeling om bijdragerecht.")}</p>}
            <div className="field"><span>{t("Bestand")}</span>
              <label className="dropzone" data-over={over || undefined} data-filled={file ? "" : undefined}
                onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); setFile(e.dataTransfer.files?.[0] ?? null); }}>
                <input className="visually-hidden" type="file" accept=".docx,.pdf,.md,.markdown,.txt"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                {file
                  ? <><strong>{file.name}</strong><span className="muted">{Math.max(1, Math.round(file.size / 1024))} KB · {t("klik of sleep om te vervangen")}</span></>
                  : <><strong>{t("Sleep een bestand hierheen of klik om te kiezen")}</strong><span className="muted">{t("Word, PDF, Markdown of tekst")}</span></>}
              </label>
            </div>
            {model && !tree
              ? <label className="row"><input type="checkbox" checked={structure} onChange={(e) => setStructure(e.target.checked)} />
                  <span>{t("Structureren met {model} (doel, stappen, rollen, uitzonderingen, open vragen)", { model })}</span></label>
              : !model && <p className="muted">{t("Er is geen taalmodel actief: het document wordt alleen omgezet naar tekst.")} <a href="#/admin/ai-model">{t("Instellingen › AI-model")}</a>.</p>}
            <div className="row">
              <button className="btn btn-primary" disabled={busy || !node || !file}>{busy ? (tree ? t("Bezig met splitsen (kan een minuut duren)...") : t("Bezig met importeren...")) : t("Importeren")}</button>
              {!busy && (!node || !file) && <span className="muted" role="note">{!node && !file ? tree ? t("Kies een afdeling en een bestand") : t("Kies een pagina en een bestand") : !node ? (tree ? t("Kies een afdeling") : t("Kies een pagina")) : t("Kies een bestand")}</span>}
              <button type="button" className="btn btn-secondary" onClick={() => setMethod(null)}>{t("Andere methode")}</button>
            </div>
          </form>}
        {done && <div className="notice" role="status">{t("Voorstel aangemaakt op {title}", { title: done.title })}{done.detail ? `: ${done.detail}` : ""}.{" "}
          <a href={done.href}>{t("Bekijk het voorstel")}</a></div>}
      </Card>}
      <Card title={t("Recente imports")}>
        {Array.isArray(recent.data) && recent.data.length === 0 && <p className="muted">{t("Nog geen imports.")}</p>}
        <div className="list">
          {(Array.isArray(recent.data) ? recent.data : []).slice(0, 8).map((r) => {
            const st = statusPill[r.status] ?? { label: r.status, tone: "neutral" };
            return <a key={r.id} className="ci" href={`#/proposals/import/${r.id}`}>
              <span>{r.file_name ?? r.title}<span className="muted" style={{ display: "block" }}>{r.parent_title} · {fmtDateNum(r.created_at)}</span></span>
              <span className={`pill tone-${st.tone}`}>{t(st.label)}</span></a>;
          })}
        </div>
      </Card>
    </div>
  );
}
