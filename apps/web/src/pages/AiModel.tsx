// Instellingen > AI-model: tabs Modellen (per functie: documentimport, Govern) | Gebruik en limieten (recht tenant.settings).
import { useEffect, useState } from "react";
import { api } from "../api";
import { isPlatformAdmin } from "../auth";
import { Card, ErrorNote, Field, Kpi, PageHead, Progress, Tabs, toneOf } from "../components/ui";
import { N, useT } from "../i18n";
import { useApi } from "../useApi";

type Provider = { id: string; label: string; default_model: string; models: { id: string; label: string }[]; missing: string[]; available: boolean };
type Cfg = { current: { provider: string; model: string } | null; active: string | null };
type State = { functions: { import: Cfg; govern: Cfg }; providers: Provider[] };
type Fn = "import" | "govern";
const FUNCTIONS: { id: Fn; title: string; text: string }[] = [
  { id: "import", title: N("Documentimport"), text: N("Structureert geïmporteerde documenten tot een voorstel (Capture).") },
  { id: "govern", title: N("Govern"), text: N("Doet voorstellen voor aanpassingen in de kennisbank. Instelling staat klaar; de functie volgt.") }];

type Limits = { tenant_used: number; tenant_limit: number; user_used: number; user_limit: number; user_limit_max: number; user_limit_set: number | null };

export function AiModel({ tab: tabParam }: { tab?: string }) {
  const t = useT();
  const tab = tabParam === "gebruik" ? "gebruik" : "modellen";
  return (
    <div className="stack">
      <PageHead title={t("AI-model")} text={t("Welk taalmodel welke functie gebruikt, en hoeveel er per dag gebruikt mag worden.")} />
      <Tabs label="AI-model" active={tab} tabs={[
        { key: "modellen", label: t("Modellen"), href: "#/admin/ai-model" },
        { key: "gebruik", label: t("Gebruik en limieten"), href: "#/admin/ai-model/gebruik" }]} />
      {tab === "modellen" ? <ModelsTab /> : <LimitsCard />}
    </div>);
}

/** Limiet per gebruiker: binnen het maximum dat team Nordstyr voor deze organisatie toestaat. */
function LimitsCard() {
  const t = useT();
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
    <Card title={t("AI-gebruik en limieten")}>
      <p className="muted">{t("Elke aanroep van het taalmodel telt mee, per kalenderdag. Als het limiet bereikt is, krijgt de gebruiker een melding en wordt er geen aanroep gedaan.")}</p>
      <ErrorNote error={s.error ?? error} />
      {d && <form className="stack" onSubmit={save}>
        <div className="kpis">
          {[[t("Organisatie vandaag"), d.tenant_used, d.tenant_limit], [t("Jij vandaag"), d.user_used, d.user_limit]].map(([l, u, m]) => {
            const left = m ? Math.round(((Number(m) - Number(u)) / Number(m)) * 100) : 0;
            return <Kpi key={String(l)} label={String(l)} value={<>{u} <small>{t("van {m}", { m: String(m) })}</small></>} tone={toneOf(left)} sub={t("aanroepen vandaag")}>
              <Progress label={t("{l}: nog beschikbaar", { l: String(l) })} done={Math.max(0, Number(m) - Number(u))} total={Number(m)} /></Kpi>;
          })}
        </div>
        <Field label={t("Limiet per gebruiker per dag (maximaal {max})", { max: d.user_limit_max })}>
          <input className="input" type="number" min={0} max={d.user_limit_max} value={value} onChange={(e) => setValue(e.target.value)} required />
        </Field>
        <p className="muted">{t("Het maximum per gebruiker en het totaal van de organisatie stelt Nordstyr in.")}</p>
        <div className="row"><button className="btn btn-primary">{t("Opslaan")}</button>{saved && <span className="muted">{t("Opgeslagen.")}</span>}</div>
      </form>}
    </Card>
  );
}

function ModelsTab() {
  const t = useT();
  const [platform, setPlatform] = useState(false);
  useEffect(() => { isPlatformAdmin().then(setPlatform); }, []);
  const s = useApi<State>("/v1/settings/ai-model");
  const missing = s.data?.providers.filter((p) => !p.available) ?? [];
  return (
    <div className="stack">
      <ErrorNote error={s.error} />
      {s.data && FUNCTIONS.map((f) => <FunctionCard key={f.id} fn={f} cfg={s.data!.functions[f.id]} providers={s.data!.providers} onSaved={s.reload} />)}
      {missing.length > 0 && <p className="muted">{t("Aanbieders zonder sleutel zijn grijs: Nordstyr heeft ze nog niet geactiveerd. Wil je er een gebruiken? Neem contact op met Nordstyr.")}{platform && <> {t("Ontbrekend")}: {missing.map((p) => `${p.label} (${p.missing.length ? p.missing.join(", ") : t("model nodig")})`).join("; ")}.</>}</p>}
    </div>);
}

function FunctionCard({ fn, cfg, providers, onSaved }: { fn: (typeof FUNCTIONS)[number]; cfg: Cfg; providers: Provider[]; onSaved: () => void }) {
  const t = useT();
  const [provider, setProvider] = useState(cfg.current?.provider ?? "default");
  const [model, setModel] = useState(cfg.current?.model ?? "");
  const [error, setError] = useState<Error | null>(null);
  const [saved, setSaved] = useState(false);
  const chosen = providers.find((p) => p.id === provider);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setError(null); setSaved(false);
    try {
      await api("/v1/settings/ai-model", { method: "PUT", body: { function: fn.id, provider: provider === "default" ? null : provider, model } });
      setSaved(true); onSaved();
    } catch (err) { setError(err as Error); }
  }
  return (
    <Card title={t(fn.title)}>
      <p className="muted">{t(fn.text)} {t("Uitkomsten gaan altijd eerst langs de eigenaar.")} {t("Nu actief:")} <strong>{cfg.active ?? t("geen (alleen omzetten)")}</strong>.</p>
      <ErrorNote error={error} />
      <form className="row" style={{ alignItems: "flex-end", flexWrap: "wrap" }} onSubmit={save}>
        <Field label={t("Aanbieder")}>
          <select className="input" value={provider} onChange={(e) => { setProvider(e.target.value); setModel(""); setSaved(false); }}>
            <option value="default">{t("Standaard van Nordstyr (Mistral Medium)")}</option>
            <option value="none">{t("Geen taalmodel (alleen omzetten)")}</option>
            {providers.map((p) => <option key={p.id} value={p.id} disabled={!p.available}>{p.label}{p.available ? "" : ` (${t("niet beschikbaar")})`}</option>)}
          </select>
        </Field>
        {chosen && <Field label={t("Model")}>
          {chosen.models.length > 0
            ? <select className="input" value={model || chosen.default_model} onChange={(e) => setModel(e.target.value)}>
                {chosen.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                {model && !chosen.models.some((m) => m.id === model) && <option value={model}>{model}</option>}
              </select>
            : <input className="input" value={model} placeholder={chosen.default_model || t("naam van het model of de deployment")}
                onChange={(e) => setModel(e.target.value)} required={!chosen.default_model} />}
        </Field>}
        <button className="btn btn-primary">{t("Opslaan")}</button>{saved && <span className="muted">{t("Opgeslagen.")}</span>}
      </form>
    </Card>);
}
