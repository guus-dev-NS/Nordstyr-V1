// Instellingen > AI-agents (recht tenant.settings): benoemde AI-uitvoerders. Per Afdeling, Proces, Taak of Stap kies je
// daarna een collega of een agent als uitvoerder, zodat zichtbaar is wie het werk doet. Een agent krijgt geen rechten of data.
import { useState } from "react";
import { api, type Agent } from "../api";
import { Card, DataTable, ErrorNote, Field, PageHead, StatusPill } from "../components/ui";
import { useT } from "../i18n";
import { useApi } from "../useApi";

type Form = { name: string; description: string; model: string };
const empty: Form = { name: "", description: "", model: "" };

export function Agents() {
  const t = useT();
  const s = useApi<{ can_manage: boolean; agents: Agent[] }>("/v1/agents");
  const [form, setForm] = useState<Form>(empty);
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState<{ id: string } & Form | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const act = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); s.reload(); } catch (e) { setError(e as Error); } };
  const body = (f: Form) => ({ name: f.name, description: f.description || null, model: f.model || null });
  const fields = (f: Form, set: (f: Form) => void) => <>
    <Field label={t("Naam")}><input className="input" value={f.name} maxLength={100} required onChange={(e) => set({ ...f, name: e.target.value })} placeholder={t("bijv. Inkoopassistent")} /></Field>
    <Field label={t("Wat doet deze agent?")}><input className="input" value={f.description} maxLength={1000} onChange={(e) => set({ ...f, description: e.target.value })} /></Field>
    <Field label={t("Draait op (optioneel)")}><input className="input" value={f.model} maxLength={100} onChange={(e) => set({ ...f, model: e.target.value })} placeholder={t("bijv. Copilot Studio, Mistral")} /></Field>
  </>;
  const list = s.data?.agents ?? [];
  return (
    <div className="stack">
      <PageHead title={t("AI-agents")} count={list.length} text={t("Een AI-agent voert taken uit. Kies hem per afdeling, proces, taak of stap als uitvoerder (tabblad Zichtbaarheid). De eigenaar blijft een mens en keurt goed; een agent krijgt geen rechten of toegang tot data.")}
        actions={s.data?.can_manage ? <button className="btn btn-primary" onClick={() => setAdding(!adding)}>{adding ? t("Annuleren") : t("+ Agent")}</button> : undefined} />
      <ErrorNote error={s.error ?? error} />
      {adding && s.data?.can_manage && <Card title={t("Agent toevoegen")}>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); act(async () => { await api("/v1/agents", { method: "POST", body: body(form) }); setForm(empty); setAdding(false); }); }}>
          {fields(form, setForm)}
          <div className="row"><button className="btn btn-primary" disabled={!form.name.trim()}>{t("Toevoegen")}</button></div>
        </form>
      </Card>}
      {edit && <Card title={t("Agent wijzigen")}>
        <form className="stack" onSubmit={(e) => { e.preventDefault();
          act(async () => { await api(`/v1/agents/${edit.id}`, { method: "PATCH", body: body(edit) }); setEdit(null); }); }}>
          {fields(edit, (f) => setEdit({ ...edit, ...f }))}
          <div className="row"><button className="btn btn-primary" disabled={!edit.name.trim()}>{t("Opslaan")}</button>
            <button type="button" className="btn btn-quiet" onClick={() => setEdit(null)}>{t("Annuleren")}</button></div>
        </form>
      </Card>}
      <Card>
        {s.data && <DataTable label="AI-agents" rows={list} rowKey={(a) => a.id} empty={t("Nog geen AI-agents.")}
          searchText={(a) => `${a.name} ${a.description ?? ""} ${a.model ?? ""}`}
          filters={[{ key: "active", label: t("In dienst"), test: (a) => a.status === "active" }, { key: "retired", label: t("Buiten dienst"), test: (a) => a.status !== "active" }]}
          columns={[
            { key: "name", header: t("Naam"), render: (a) => <><span className="tag tag-ai">AI</span> <strong>{a.name}</strong></> },
            { key: "desc", header: t("Taak"), render: (a) => <span className="muted">{a.description}</span> },
            { key: "model", header: t("Draait op"), render: (a) => <span className="muted">{a.model}</span> },
            { key: "status", header: t("Status"), render: (a) => a.status === "active" ? <StatusPill tone="ok">{t("In dienst")}</StatusPill> : <StatusPill>{t("Buiten dienst")}</StatusPill> }]}
          rowActions={s.data.can_manage ? (a) => [
            { label: t("Wijzigen"), onClick: () => setEdit({ id: a.id, name: a.name, description: a.description ?? "", model: a.model ?? "" }) },
            { label: a.status === "active" ? t("Buiten dienst") : t("In dienst"), onClick: () => act(() => api(`/v1/agents/${a.id}`, { method: "PATCH", body: { status: a.status === "active" ? "retired" : "active" } })) },
            { label: t("Verwijderen"), danger: true, onClick: () => act(() => api(`/v1/agents/${a.id}`, { method: "DELETE" })) }] : undefined} />}
      </Card>
    </div>
  );
}
