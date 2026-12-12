// Platformscherm Demo-omgevingen: demotenant aanmaken, set laden met voortgang, terug naar beginstand,
// volledig resetten (naam typen) en het log van resets. Alleen team NordStyr.
import { useRef, useState } from "react";
import { Card, DataTable, ErrorNote, Field, StatusPill } from "../components/ui";
import { fmtDateTime, useT } from "../i18n";
import { useApi } from "../useApi";
import { demoBaseline, demoCreate, demoLoad, demoReset, demoOverview, type DemoOverview, type DemoTenant, type LoadProgress } from "../demoApi";

export function PlatformDemo() {
  const t = useT();
  const ov = useApi<DemoOverview>("/platform/demo");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const reload = () => { void demoOverview; ov.reload(); };
  const sets = ov.data?.sets ?? [];
  return (
    <div className="stack">
      <ErrorNote error={error ?? ov.error} />
      <Card title={t("Demo-omgevingen")} actions={!adding && <button className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>{t("Demotenant aanmaken")}</button>}>
        <p className="muted">{t("Een demotenant is een aparte, volledig te resetten omgeving met een gevulde fictieve organisatie. Alleen team NordStyr ziet dit. Kies een set om te laden; resetten wist alles in deze tenant.")}</p>
        {adding && <NewDemo onCancel={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} onError={setError} />}
        {ov.data && <DataTable label="Demo-omgevingen" rows={ov.data.tenants} rowKey={(d) => d.id}
          empty={t("Nog geen demotenant. Maak er een aan om een set te laden.")}
          columns={[
            { key: "name", header: t("Omgeving"), render: (d) => d.name },
            { key: "set", header: t("Geladen set"), render: (d) => d.loaded_set
              ? <StatusPill tone="ok">{sets.find((s) => s.code === d.loaded_set)?.name ?? d.loaded_set}</StatusPill> : <span className="muted">{t("Leeg")}</span> },
            { key: "at", header: t("Geladen op"), render: (d) => d.loaded_at ? fmtDateTime(d.loaded_at) : "–" },
          ]} />}
        {ov.data?.tenants.map((d) => <DemoPanel key={d.id} d={d} sets={sets} onChange={reload} onError={setError} />)}
      </Card>
      <Card title={t("Log van demo-acties")}>
        {ov.data && <DataTable label="Demo-log" rows={ov.data.events} rowKey={(e) => String(e.id)} empty={t("Nog geen demo-acties.")}
          columns={[
            { key: "at", header: t("Wanneer"), render: (e) => fmtDateTime(e.created_at) },
            { key: "tenant", header: t("Omgeving"), render: (e) => e.tenant_name },
            { key: "action", header: t("Actie"), render: (e) => e.action === "reset" ? t("Reset") : e.action === "create" ? t("Aangemaakt") : e.action },
            { key: "set", header: t("Set"), render: (e) => e.set_code ?? "–" },
            { key: "rows", header: t("Rijen gewist"), render: (e) => e.rows_deleted ?? "–" },
          ]} />}
      </Card>
    </div>
  );
}

function NewDemo({ onDone, onCancel, onError }: { onDone: () => void; onCancel: () => void; onError: (e: Error | null) => void }) {
  const t = useT();
  const [f, setF] = useState({ name: "", email: "" });
  const create = async () => { onError(null); try { await demoCreate(f.name.trim(), f.email.trim()); onDone(); } catch (e) { onError(e as Error); } };
  return (
    <div className="stack">
      <Field label={t("Naam demo-organisatie")}><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label={t("E-mail beheerder (@demo.invalid)")}><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <div><button className="btn btn-primary" disabled={!f.name.trim() || !f.email.includes("@")} onClick={create}>{t("Aanmaken")}</button>{" "}
        <button className="btn btn-secondary" onClick={onCancel}>{t("Annuleren")}</button></div>
    </div>);
}

function DemoPanel({ d, sets, onChange, onError }: { d: DemoTenant; sets: { code: string; name: string; description?: string }[]; onChange: () => void; onError: (e: Error | null) => void }) {
  const t = useT();
  const [set, setSet] = useState(sets[0]?.code ?? "");
  const [prog, setProg] = useState<LoadProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [resetting, setResetting] = useState(false);
  const stop = useRef({ stop: false });
  const run = async (fn: () => Promise<unknown>) => {
    onError(null); setBusy(true);
    try { await fn(); } catch (e) { onError(e as Error); } finally { setBusy(false); setProg(null); onChange(); }
  };
  const pct = prog && prog.total ? Math.min(100, Math.round((prog.done / prog.total) * 100)) : 0;
  const chosen = sets.find((s) => s.code === (set || sets[0]?.code));
  return (
    <section className="stack" aria-label={d.name}>
      <h3>{d.name}</h3>
      <div className="row">
        <Field label={t("Set")}><select className="input" value={set} disabled={busy} onChange={(e) => setSet(e.target.value)}>
          {sets.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</select></Field>
        <button className="btn btn-primary" disabled={busy || !sets.length || !!d.loaded_set}
          onClick={() => run(() => demoLoad(d.id, set || sets[0].code, setProg, stop.current))}>{t("Set laden")}</button>
        <button className="btn btn-secondary" disabled={busy || !d.loaded_set} onClick={() => run(() => demoBaseline(d.id))}>{t("Terug naar beginstand")}</button>
        <button className="btn btn-secondary" disabled={busy} onClick={() => setResetting(!resetting)}>{t("Volledig resetten")}</button>
      </div>
      {chosen?.description && <p className="muted">{chosen.description}</p>}
      {d.loaded_set && <p className="muted">{t("Er staat al een set in deze tenant. Reset eerst volledig om een andere te laden.")}</p>}
      {busy && prog && <div className="progress">
        <span className="bar-track" role="progressbar" aria-label={t("Voortgang laden")} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <span className="bar-fill" style={{ width: `${pct}%` }} /></span>
        <small>{t("{done} van {total}", { done: prog.done, total: prog.total })} · {prog.phase}</small></div>}
      {resetting && <div className="stack">
        <p className="muted">{t("Volledig resetten wist alle gegevens in deze demotenant definitief. Typ de naam om te bevestigen.")}</p>
        <div className="row">
          <input className="input" aria-label={t("Naam ter bevestiging")} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <button className="btn btn-primary" disabled={busy || confirm !== d.name}
            onClick={() => run(async () => { await demoReset(d.id, confirm); setConfirm(""); setResetting(false); })}>{t("Definitief resetten")}</button>
        </div>
      </div>}
    </section>);
}
