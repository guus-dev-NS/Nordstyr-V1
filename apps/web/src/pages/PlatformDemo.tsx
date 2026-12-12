// Platformscherm Demo-omgevingen: demotenant aanmaken, pakket (set) uploaden en laden met voortgang,
// terug naar beginstand, volledig resetten (naam typen) en het log van demo-acties. Alleen team NordStyr.
import { useEffect, useRef, useState } from "react";
import { Card, DataTable, ErrorNote, Field, StatusPill } from "../components/ui";
import { fmtDateTime, useT } from "../i18n";
import { useApi } from "../useApi";
import { demoCreate, demoEvents, demoList, demoPct, demoReset, demoRestore, demoRun, demoUploadPack, type DemoEvent, type DemoStatus, type DemoTenant } from "../demoApi";

export function PlatformDemo() {
  const t = useT();
  const list = useApi<DemoTenant[]>(demoList);
  const events = useApi<DemoEvent[]>(demoEvents);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const reload = () => { list.reload(); events.reload(); };
  return (
    <div className="stack">
      <ErrorNote error={error ?? list.error ?? events.error} />
      <Card title={t("Demo-omgevingen")} actions={!adding && <button className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>{t("Demotenant aanmaken")}</button>}>
        <p className="muted">{t("Een demotenant is een aparte, volledig te resetten omgeving met een gevulde fictieve organisatie. Alleen team NordStyr ziet dit. Upload een set (pakketbestand) om te laden; resetten wist alles in deze tenant.")}</p>
        {adding && <NewDemo onCancel={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} onError={setError} />}
        {list.data && <DataTable label="Demo-omgevingen" rows={list.data} rowKey={(d) => d.id}
          empty={t("Nog geen demotenant. Maak er een aan om een set te laden.")}
          columns={[
            { key: "name", header: t("Omgeving"), render: (d) => d.name },
            { key: "set", header: t("Geladen set"), render: (d) => d.load_status === "ready" ? <StatusPill tone="ok">{d.pack ?? "–"}</StatusPill>
              : d.load_status === "failed" ? <StatusPill tone="bad">{t("Mislukt")}</StatusPill>
              : d.load_status === "loading" ? <StatusPill tone="warn">{t("Bezig")}</StatusPill> : <span className="muted">{t("Leeg")}</span> },
            { key: "nodes", header: t("Onderdelen"), render: (d) => d.nodes ?? "–" },
            { key: "at", header: t("Geladen op"), render: (d) => d.finished_at ? fmtDateTime(d.finished_at) : "–" },
          ]} />}
        {list.data?.map((d) => <DemoPanel key={d.id} d={d} onChange={reload} onError={setError} />)}
      </Card>
      <Card title={t("Log van demo-acties")}>
        {events.data && <DataTable label="Demo-log" rows={events.data} rowKey={(e) => String(e.id)} empty={t("Nog geen demo-acties.")}
          columns={[
            { key: "at", header: t("Wanneer"), render: (e) => fmtDateTime(e.created_at) },
            { key: "tenant", header: t("Omgeving"), render: (e) => e.tenant_name },
            { key: "action", header: t("Actie"), render: (e) => e.action === "reset" ? t("Reset") : e.action === "create" ? t("Aangemaakt") : t("Geladen") },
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

function DemoPanel({ d, onChange, onError }: { d: DemoTenant; onChange: () => void; onError: (e: Error | null) => void }) {
  const t = useT();
  const [st, setSt] = useState<DemoStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(d.load_status === "failed" ? "" : null);
  const [confirm, setConfirm] = useState("");
  const [mode, setMode] = useState<"" | "restore" | "reset">("");
  const stop = useRef({ stop: false });
  useEffect(() => () => { stop.current.stop = true; }, []);
  const finish = (s: DemoStatus) => setFailed(s.status === "failed" ? (s.error ?? "") : null);
  const run = async (fn: () => Promise<DemoStatus | unknown>, loop = false) => {
    onError(null); setBusy(true); setFailed(null); stop.current.stop = false;
    try {
      const r = await fn();
      if (loop) finish(await demoRun(d.id, (r as DemoStatus | null) ?? null, setSt, stop.current));
    } catch (e) { onError(e as Error); } finally { setBusy(false); onChange(); }
  };
  const upload = (file: File) => run(async () => demoUploadPack(d.id, JSON.parse(await file.text())), true);
  const pct = demoPct(st);
  const hasSet = d.load_status === "ready" || d.load_status === "failed" || d.load_status === "loading";
  return (
    <section className="stack" aria-label={d.name}>
      <h3>{d.name}</h3>
      <div className="row">
        <label className={`btn btn-primary${busy || hasSet ? " disabled" : ""}`}>{t("Set laden…")}
          <input type="file" accept="application/json,.json" hidden disabled={busy || hasSet}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} /></label>
        {(d.load_status === "loading" || failed !== null) && <button className="btn btn-secondary" disabled={busy} onClick={() => run(() => Promise.resolve(null), true)}>{failed !== null ? t("Opnieuw proberen") : t("Verder laden")}</button>}
        <button className="btn btn-secondary" disabled={busy || !d.pack} onClick={() => setMode(mode === "restore" ? "" : "restore")}>{t("Terug naar beginstand")}</button>
        <button className="btn btn-secondary" disabled={busy} onClick={() => setMode(mode === "reset" ? "" : "reset")}>{t("Volledig resetten")}</button>
      </div>
      {hasSet && <p className="muted">{t("Er staat al een set in deze tenant. Reset eerst volledig om een andere te laden.")}</p>}
      {failed !== null && <div className="notice" role="alert">{t("Laden mislukt.")} {failed}</div>}
      {busy && st && <div className="progress">
        <span className="bar-track" role="progressbar" aria-label={t("Voortgang laden")} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <span className="bar-fill" style={{ width: `${pct}%` }} /></span>
        <small>{pct}% · {st.phase_name ?? ""}{st.phase_name === "afronden" ? ` · ${t("kan even duren")}` : ""}</small></div>}
      {busy && !st && <p className="muted" role="status">{t("Bezig, dit kan tot een minuut duren…")}</p>}
      {mode && <div className="stack">
        <p className="muted">{mode === "reset"
          ? t("Volledig resetten wist alle gegevens in deze demotenant definitief. Typ de naam om te bevestigen.")
          : t("Terug naar beginstand wist alle wijzigingen en laadt dezelfde set opnieuw. Typ de naam om te bevestigen.")}</p>
        <div className="row">
          <input className="input" aria-label={t("Naam ter bevestiging")} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <button className="btn btn-primary" disabled={busy || confirm !== d.name}
            onClick={() => run(async () => { const m = mode; setMode(""); setConfirm(""); return m === "reset" ? demoReset(d.id, d.name) : demoRestore(d.id, d.name); }, mode === "restore")}>
            {mode === "reset" ? t("Definitief resetten") : t("Terug naar beginstand")}</button>
        </div>
      </div>}
    </section>);
}
