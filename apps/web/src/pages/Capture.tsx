// Capture: kennis vastleggen. Zelf schrijven in de bibliotheek, of een document importeren als voorstel.
import { useState } from "react";
import { api, type Item } from "../api";
import { Card, ErrorNote, Field } from "../components/ui";
import { useApi } from "../useApi";

type Options = { model: string | null; max_bytes: number };
const errors: Record<string, string> = {
  unsupported: "Dit bestandstype wordt niet ondersteund. Gebruik Word (.docx), PDF, Markdown of tekst.",
  empty: "Er staat geen leesbare tekst in dit bestand.", unreadable: "Dit bestand kon niet gelezen worden.",
  too_large: "Het bestand is te groot.",
  no_model: "Er is geen taalmodel beschikbaar om het document te splitsen. Kies onder Instellingen > AI-model een model, of zet het splitsen uit.",
  model_failed: "Het taalmodel kon dit document niet splitsen. Probeer het opnieuw of importeer zonder splitsen.",
  level: "Splitsen in proces, taken en stappen kan alleen op een kast of een proces.",
};

export function Capture() {
  const targets = useApi<Item[]>("/v1/library/contributable-nodes");
  const options = useApi<Options>("/v1/library/import-options");
  const [node, setNode] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [structure, setStructure] = useState(true);
  const [split, setSplit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [done, setDone] = useState<{ href: string; title: string; detail?: string } | null>(null);
  const position = targets.data?.find((t) => t.id === node)?.position;
  const canSplit = !!options.data?.model && (position === 2 || position === 3);
  const tree = canSplit && split;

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
      if (tree) {
        const r = await api<{ id: string; tasks: number; decisions: number; steps: number }>(`/v1/library/nodes/${node}/import`, { method: "POST", body: form });
        setDone({ href: `#/proposals/import/${r.id}`, title, detail: `${r.tasks} taken, ${r.decisions} beslispunten, ${r.steps} stappen` });
      } else {
        const r = await api<{ version: number }>(`/v1/library/nodes/${node}/import`, { method: "POST", body: form });
        setDone({ href: `#/proposals/${node}/${r.version}`, title });
      }
      setFile(null); (e.target as HTMLFormElement).reset();
    } catch (err) {
      setError(new Error(errors[(err as Error).message] ?? (err as Error).message));
    } finally { setBusy(false); }
  }

  const model = options.data?.model;
  return (
    <div className="stack">
      <h1>Kennis vastleggen</h1>
      <Card title="Document importeren">
        <p className="muted">Upload een bestaand document. NordStyr zet het om naar een voorstel op de gekozen pagina; de eigenaar beoordeelt het voordat het naar je AI-toepassingen gaat.</p>
        <ErrorNote error={targets.error ?? error} />
        {targets.data && targets.data.length === 0
          ? <p className="muted">Je hebt nog geen pagina waarop je mag bijdragen. Vraag een eigenaar om bijdragerecht, of maak eerst een pagina in de bibliotheek.</p>
          : <form className="stack import-form" onSubmit={submit}>
            <Field label="Pagina">
              <select className="input" value={node} onChange={(e) => setNode(e.target.value)} required>
                <option value="">Kies een pagina</option>
                {targets.data?.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
              </select>
            </Field>
            <div className="field"><span>Bestand</span>
              <label className="dropzone" data-over={over || undefined} data-filled={file ? "" : undefined}
                onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); setFile(e.dataTransfer.files?.[0] ?? null); }}>
                <input className="visually-hidden" type="file" accept=".docx,.pdf,.md,.markdown,.txt"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                {file
                  ? <><strong>{file.name}</strong><span className="muted">{Math.max(1, Math.round(file.size / 1024))} KB · klik of sleep om te vervangen</span></>
                  : <><strong>Sleep een bestand hierheen of klik om te kiezen</strong><span className="muted">Word, PDF, Markdown of tekst</span></>}
              </label>
            </div>
            <div className="stack import-options">
            {canSplit && <label className="row"><input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} />
              <span>Splitsen in {position === 2 ? "proces, taken en stappen" : "taken en stappen"} met volgorde, beslispunten en schema ({model})</span></label>}
            {model && !tree
              ? <label className="row"><input type="checkbox" checked={structure} onChange={(e) => setStructure(e.target.checked)} />
                  <span>Structureren met {model} (doel, stappen, rollen, uitzonderingen, open vragen)</span></label>
              : !model && <p className="muted">Er is geen taalmodel ingesteld: het document wordt alleen omgezet naar tekst.</p>}
            </div>
            <div className="row"><button className="btn btn-primary" disabled={busy || !node || !file}>{busy ? (tree ? "Bezig met splitsen (kan een minuut duren)..." : "Bezig met importeren...") : "Importeren"}</button></div>
          </form>}
        {done && <div className="notice" role="status">Voorstel aangemaakt op {done.title}{done.detail ? `: ${done.detail}` : ""}.{" "}
          <a href={done.href}>Bekijk het voorstel</a></div>}
      </Card>
      <Card title="Zelf schrijven">
        <p className="muted">Maak een pagina in de bibliotheek en schrijf de kennis direct uit.</p>
        <div className="row"><a className="btn btn-secondary" href="#/library">Naar de bibliotheek</a></div>
      </Card>
    </div>
  );
}
