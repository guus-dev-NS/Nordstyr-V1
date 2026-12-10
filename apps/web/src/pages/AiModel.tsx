// Instellingen > AI-model: de klant kiest zelf het taalmodel voor documentimport (recht tenant.settings).
import { useEffect, useState } from "react";
import { api } from "../api";
import { Card, ErrorNote, Field } from "../components/ui";
import { useApi } from "../useApi";

type Provider = { id: string; label: string; default_model: string; models: { id: string; label: string }[]; missing: string[]; available: boolean };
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
            <option value="default">Standaard van NordStyr (Mistral Medium)</option>
            <option value="none">Geen taalmodel (alleen omzetten)</option>
            {s.data.providers.map((p) => <option key={p.id} value={p.id} disabled={!p.available}>{p.label}{p.available ? "" : " (niet beschikbaar)"}</option>)}
          </select>
        </Field>
        {chosen && <Field label="Model">
          {chosen.models.length > 0
            ? <select className="input" value={model || chosen.default_model} onChange={(e) => setModel(e.target.value)}>
                {chosen.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                {model && !chosen.models.some((m) => m.id === model) && <option value={model}>{model}</option>}
              </select>
            : <input className="input" value={model} placeholder={chosen.default_model || "naam van het model of de deployment"}
                onChange={(e) => setModel(e.target.value)} required={!chosen.default_model} />}
        </Field>}
        {s.data.providers.some((p) => !p.available) && <p className="muted">Aanbieders zonder sleutel zijn grijs; NordStyr beheert de sleutels als secret van de API. Ontbrekend: {s.data.providers.filter((p) => !p.available).map((p) => `${p.label} (${p.missing.length ? p.missing.join(", ") : "model nodig"})`).join("; ")}.</p>}
        <div className="row"><button className="btn btn-primary">Opslaan</button>{saved && <span className="muted">Opgeslagen.</span>}</div>
      </form>}
    </Card>
  );
}
