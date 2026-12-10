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
};

export function Capture() {
  const targets = useApi<Item[]>("/v1/library/contributable-nodes");
  const options = useApi<Options>("/v1/library/import-options");
  const [node, setNode] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [structure, setStructure] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [done, setDone] = useState<{ node: string; version: number; title: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!node || !file) return;
    const form = new FormData();
    form.append("file", file);
    form.append("structure", structure ? "1" : "0");
    setBusy(true); setError(null); setDone(null);
    try {
      const r = await api<{ version: number }>(`/v1/library/nodes/${node}/import`, { method: "POST", body: form });
      setDone({ node, version: r.version, title: targets.data?.find((t) => t.id === node)?.title ?? "" });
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
          : <form className="stack" onSubmit={submit}>
            <Field label="Pagina">
              <select className="input" value={node} onChange={(e) => setNode(e.target.value)} required>
                <option value="">Kies een pagina</option>
                {targets.data?.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
              </select>
            </Field>
            <Field label="Bestand (Word, PDF, Markdown of tekst)">
              <input className="input" type="file" accept=".docx,.pdf,.md,.markdown,.txt" required
                onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </Field>
            {model
              ? <label className="row"><input type="checkbox" checked={structure} onChange={(e) => setStructure(e.target.checked)} />
                  <span>Structureren met {model} (doel, stappen, rollen, uitzonderingen, open vragen)</span></label>
              : <p className="muted">Er is geen taalmodel ingesteld: het document wordt alleen omgezet naar tekst.</p>}
            <div className="row"><button className="btn btn-primary" disabled={busy || !node || !file}>{busy ? "Bezig met importeren..." : "Importeren"}</button></div>
          </form>}
        {done && <div className="notice" role="status">Voorstel aangemaakt op {done.title}.{" "}
          <a href={`#/proposals/${done.node}/${done.version}`}>Bekijk het voorstel</a></div>}
      </Card>
      <Card title="Zelf schrijven">
        <p className="muted">Maak een pagina in de bibliotheek en schrijf de kennis direct uit.</p>
        <div className="row"><a className="btn btn-secondary" href="#/library">Naar de bibliotheek</a></div>
      </Card>
    </div>
  );
}
