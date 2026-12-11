// Instellingen > AI-agents (recht tenant.settings): benoemde AI-uitvoerders. Per Afdeling, Proces, Taak of Stap kies je
// daarna een collega of een agent als uitvoerder, zodat zichtbaar is wie het werk doet. Een agent krijgt geen rechten of data.
import { useState } from "react";
import { api, type Agent } from "../api";
import { Card, ErrorNote, Field } from "../components/ui";
import { useApi } from "../useApi";

type Form = { name: string; description: string; model: string };
const empty: Form = { name: "", description: "", model: "" };

export function Agents() {
  const s = useApi<{ can_manage: boolean; agents: Agent[] }>("/v1/agents");
  const [form, setForm] = useState<Form>(empty);
  const [edit, setEdit] = useState<{ id: string } & Form | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const act = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); s.reload(); } catch (e) { setError(e as Error); } };
  const body = (f: Form) => ({ name: f.name, description: f.description || null, model: f.model || null });
  const fields = (f: Form, set: (f: Form) => void) => <>
    <Field label="Naam"><input className="input" value={f.name} maxLength={100} required onChange={(e) => set({ ...f, name: e.target.value })} placeholder="bijv. Inkoopassistent" /></Field>
    <Field label="Wat doet deze agent?"><input className="input" value={f.description} maxLength={1000} onChange={(e) => set({ ...f, description: e.target.value })} /></Field>
    <Field label="Draait op (optioneel)"><input className="input" value={f.model} maxLength={100} onChange={(e) => set({ ...f, model: e.target.value })} placeholder="bijv. Copilot Studio, Mistral" /></Field>
  </>;
  const list = s.data?.agents ?? [];
  return (
    <div className="stack">
      <Card title="AI-agents">
        <p className="muted">Een AI-agent is een AI die taken uitvoert. Kies hem per afdeling, proces, taak of stap als uitvoerder (tabblad Zichtbaarheid).
          De eigenaar blijft altijd een mens en keurt goed. Een agent krijgt via Nordstyr geen rechten of toegang tot data.</p>
        <ErrorNote error={s.error ?? error} />
        {s.data && !list.length && <p className="muted">Nog geen AI-agents.</p>}
        {list.length > 0 && <table><tbody>{list.map((a) => edit?.id === a.id
          ? <tr key={a.id}><td colSpan={4}><form className="stack" onSubmit={(e) => { e.preventDefault();
              act(async () => { await api(`/v1/agents/${a.id}`, { method: "PATCH", body: body(edit) }); setEdit(null); }); }}>
              {fields(edit, (f) => setEdit({ ...edit, ...f }))}
              <div className="row"><button className="btn btn-primary" disabled={!edit.name.trim()}>Opslaan</button>
                <button type="button" className="btn btn-quiet" onClick={() => setEdit(null)}>Annuleren</button></div>
            </form></td></tr>
          : <tr key={a.id}>
              <td><span className="tag tag-ai">AI</span> <strong>{a.name}</strong>{a.status === "retired" && <span className="muted"> · buiten dienst</span>}</td>
              <td className="muted">{a.description}</td>
              <td className="muted">{a.model}</td>
              <td style={{ textAlign: "right" }}>{s.data?.can_manage && <span className="row">
                <button className="btn btn-sm btn-quiet" onClick={() => setEdit({ id: a.id, name: a.name, description: a.description ?? "", model: a.model ?? "" })}>Wijzigen</button>
                <button className="btn btn-sm btn-quiet" onClick={() => act(() => api(`/v1/agents/${a.id}`, { method: "PATCH",
                  body: { status: a.status === "active" ? "retired" : "active" } }))}>{a.status === "active" ? "Buiten dienst" : "In dienst"}</button>
                <button className="btn btn-sm btn-quiet" title="Waar deze agent uitvoerder is, wordt dat leeg"
                  onClick={() => act(() => api(`/v1/agents/${a.id}`, { method: "DELETE" }))}>Verwijderen</button></span>}</td>
            </tr>)}</tbody></table>}
      </Card>
      {s.data?.can_manage && <Card title="Agent toevoegen">
        <form className="stack" onSubmit={(e) => { e.preventDefault(); act(async () => { await api("/v1/agents", { method: "POST", body: body(form) }); setForm(empty); }); }}>
          {fields(form, setForm)}
          <div className="row"><button className="btn btn-primary" disabled={!form.name.trim()}>Toevoegen</button></div>
        </form>
      </Card>}
    </div>
  );
}
