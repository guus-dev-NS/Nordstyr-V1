// Instellingen > AI-model: de klant kiest zelf het taalmodel voor documentimport (recht tenant.settings).
import { useEffect, useState } from "react";
import { api } from "../api";
import { isPlatformAdmin } from "../auth";
import { Card, ErrorNote, Field, Kpi, PageHead, Progress, toneOf } from "../components/ui";
import { useApi } from "../useApi";

type Provider = { id: string; label: string; default_model: string; models: { id: string; label: string }[]; missing: string[]; available: boolean };
type State = { current: { provider: string; model: string } | null; active: string | null; providers: Provider[] };

type Limits = { tenant_used: number; tenant_limit: number; user_used: number; user_limit: number; user_limit_max: number; user_limit_set: number | null };

export function AiModel() {
  return <div className="stack"><PageHead title="AI-model" text="Kies het taalmodel voor documentimport en bepaal het dagelijks gebruik." /><LimitsCard /><ModelCard /></div>;
}

/** Limiet per gebruiker: binnen het maximum dat team Nordstyr voor deze organisatie toestaat. */
function LimitsCard() {
  const s = useApi<Limits>("/v1/settings/ai-limits");
  const [value, setValue] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (s.data) setValue(String(s.data.user_limit)); }, [s.data]);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setError(null); setSaved(false);
    try { await api("/v1/settings/ai-limits", { method: "PUT", body: { user_limit: Number(value) } }); setSaved(true); s.reload(); }
    catch (err) { setError(err as Error); }
  }
  const d = s.data;
  return (
    <Card title="AI-gebruik en limieten">
      <p className="muted">Elke aanroep van het taalmodel telt mee, per kalenderdag. Als het limiet bereikt is, krijgt de gebruiker een melding en wordt er geen aanroep gedaan.</p>
      <ErrorNote error={s.error ?? error} />
      {d && <form className="stack" onSubmit={save}>
        <div className="kpis">
          {[["Organisatie vandaag", d.tenant_used, d.tenant_limit], ["Jij vandaag", d.user_used, d.user_limit]].map(([l, u, m]) => {
            const left = m ? Math.round(((Number(m) - Number(u)) / Number(m)) * 100) : 0;
            return <Kpi key={String(l)} label={String(l)} value={<>{u} <small>van {m}</small></>} tone={toneOf(left)} sub="aanroepen vandaag">
              <Progress label={`${l}: nog beschikbaar`} done={Math.max(0, Number(m) - Number(u))} total={Number(m)} /></Kpi>;
          })}
        </div>
        <Field label={`Limiet per gebruiker per dag (maximaal ${d.user_limit_max})`}>
          <input className="input" type="number" min={0} max={d.user_limit_max} value={value} onChange={(e) => setValue(e.target.value)} required />
        </Field>
        <p className="muted">Het maximum per gebruiker en het totaal van de organisatie stelt Nordstyr in.</p>
        <div className="row"><button className="btn btn-primary">Opslaan</button>{saved && <span className="muted">Opgeslagen.</span>}</div>
      </form>}
    </Card>
  );
}

function ModelCard() {
  const [platform, setPlatform] = useState(false);
  useEffect(() => { isPlatformAdmin().then(setPlatform); }, []);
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
            <option value="default">Standaard van Nordstyr (Mistral Medium)</option>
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
        {s.data.providers.some((p) => !p.available) && <p className="muted">Aanbieders zonder sleutel zijn grijs; Deze zijn nog niet door Nordstyr geactiveerd. Wil je er een gebruiken? Neem contact op met Nordstyr.{platform && <> Ontbrekend: {s.data.providers.filter((p) => !p.available).map((p) => `${p.label} (${p.missing.length ? p.missing.join(", ") : "model nodig"})`).join("; ")}.</>}</p>}
        <div className="row"><button className="btn btn-primary">Opslaan</button>{saved && <span className="muted">Opgeslagen.</span>}</div>
      </form>}
    </Card>
  );
}
