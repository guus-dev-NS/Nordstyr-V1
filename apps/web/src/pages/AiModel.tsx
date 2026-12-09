// Instellingen > AI-model: de klant kiest zelf het taalmodel voor documentimport (recht tenant.settings).
import { useEffect, useState } from "react";
import { api } from "../api";
import { Card, ErrorNote, Field } from "../components/ui";
import { useApi } from "../useApi";

type Provider = { id: string; label: string; default_model: string; available: boolean };
type State = { current: { provider: string; model: string } | null; active: string | null; providers: Provider[] };

export function AiModel() {
  const s = useApi<State>("/v1/settings/ai-model");
  const [provider, setProvider] = useState("default");
  const [model, setModel] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!s.data) return;
    setProvider(s.data.current?.provider ?? "default"); setModel(s.data.current?.model ?? "");
  }, [s.data]);

  const chosen = s.data?.providers.find((p) => p.id === provider);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setError(null); setSaved(false);
    try {
      await api("/v1/settings/ai-model", { method: "PUT", body: { provider: provider === "default" ? null : provider, model } });
      setSaved(true); s.reload();
    } catch (err) { setError(err as Error); }
  }
  return (
    <Card title="AI-model voor documentimport">
      <p className="muted">Het model structureert geïmporteerde documenten tot een voorstel. Uitkomsten gaan altijd eerst langs de eigenaar.
        Nu actief: <strong>{s.data?.active ?? "geen (alleen omzetten)"}</strong>.</p>
      <ErrorNote error={s.error ?? error} />
      {s.data && <form className="stack" onSubmit={save}>
        <Field label="Aanbieder">
          <select className="input" value={provider} onChange={(e) => { setProvider(e.target.value); setModel(""); }}>
            <option value="default">Standaard van NordStyr</option>
            <option value="none">Geen taalmodel (alleen omzetten)</option>
            {s.data.providers.map((p) => <option key={p.id} value={p.id} disabled={!p.available}>{p.label}{p.available ? "" : " (niet beschikbaar)"}</option>)}
          </select>
        </Field>
        {chosen && <Field label="Model">
          <input className="input" value={model} placeholder={chosen.default_model || "naam van het model of de deployment"}
            onChange={(e) => setModel(e.target.value)} required={!chosen.default_model} />
        </Field>}
        <div className="row"><button className="btn btn-primary">Opslaan</button>{saved && <span className="muted">Opgeslagen.</span>}</div>
      </form>}
    </Card>
  );
}
