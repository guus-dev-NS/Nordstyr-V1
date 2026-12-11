import { PageHead } from "../components/ui";
import { useT } from "../i18n";
import { START_PAGES, setPrefs, usePrefs, type Prefs } from "../prefs";

function Choice<K extends keyof Prefs>({ label, name, options }: { label: string; name: K; options: [Prefs[K], string][] }) {
  const prefs = usePrefs();
  return (
    <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
      <legend><strong>{label}</strong></legend>
      <div className="row" role="radiogroup" aria-label={label}>
        {options.map(([v, text]) => (
          <button key={String(v)} type="button" role="radio" aria-checked={prefs[name] === v}
            className={`btn btn-sm ${prefs[name] === v ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setPrefs({ [name]: v } as Partial<Prefs>)}>{text}</button>))}
      </div>
    </fieldset>);
}

/** Persoonlijke interfacevoorkeuren: gelden alleen voor jou, in deze browser. */
export function System() {
  const t = useT();
  return (
    <div className="stack">
      <PageHead title={t("Systeem")} text={t("Persoonlijke voorkeuren voor de interface. Ze gelden alleen voor jou, in deze browser.")} />
      <div className="card stack">
        <Choice label={t("Taal")} name="lang" options={[["nl", "Nederlands"], ["en", "English"]]} />
        <Choice label={t("Thema")} name="theme" options={[["light", t("Licht")], ["dark", t("Donker")], ["system", t("Systeeminstelling")]]} />
        <Choice label={t("Dichtheid")} name="density" options={[["normal", t("Normaal")], ["compact", t("Compact")]]} />
        <Choice label={t("Startpagina")} name="start" options={Object.entries(START_PAGES).map(([k, v]) => [k, t(v)] as [string, string])} />
      </div>
    </div>);
}
