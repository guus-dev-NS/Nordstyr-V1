// Leveringslog: wat NordStyr aan welke AI-toepassing leverde, voor welke vraag en welke versies.
// Iedereen ziet zijn eigen leveringen; met audit-recht die van de hele organisatie.
import { useState } from "react";
import { api } from "../api";
import { Card, ErrorNote, Field } from "../components/ui";
import { useApi } from "../useApi";

type Row = { id: string; at: string; user_id: string; user: string | null; client: string; tool: string; query: string | null;
  items: { id: string; version: number | null; title: string | null }[] };
type Page = { items: Row[]; scope: "own" | "organization"; next: string | null };
type Facets = { users: { id: string; name: string }[]; clients: string[] };

const toolLabel: Record<string, string> = {
  get_context: "Context voor een vraag", get_page: "Pagina", get_guardrails: "Organisatiebrede kennis",
};

export function Deliveries() {
  const facets = useApi<Facets>("/v1/deliveries/facets");
  const [f, setF] = useState({ user: "", client: "", from: "", to: "" });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const first = useApi<Page>(`/v1/deliveries${qs ? `?${qs}` : ""}`);
  const [more, setMore] = useState<{ qs: string; items: Row[]; next: string | null } | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const extra = more?.qs === qs ? more : null;
  const items = [...(first.data?.items ?? []), ...(extra?.items ?? [])];
  const next = extra ? extra.next : first.data?.next;
  const org = first.data?.scope === "organization";
  const loadMore = async () => {
    try {
      const r = await api<Page>(`/v1/deliveries?${qs}${qs ? "&" : ""}before=${next}`);
      setMore({ qs, items: [...(extra?.items ?? []), ...r.items], next: r.next });
    } catch (e) { setError(e as Error); }
  };
  return (
    <>
      <div className="head"><h1>Leveringslog</h1></div>
      <p className="muted">{org ? "Wat NordStyr aan AI-toepassingen leverde, voor iedereen in de organisatie." : "Wat NordStyr aan jouw AI-toepassingen leverde."}{" "}
        Alleen goedgekeurde versies worden geleverd. Titels van pagina's die je zelf niet mag lezen blijven verborgen.</p>
      <ErrorNote error={error ?? first.error ?? facets.error} />
      <Card>
        <div className="row">
          {org && <Field label="Gebruiker"><select className="input" value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })}>
            <option value="">Iedereen</option>
            {facets.data?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>}
          <Field label="AI-toepassing"><select className="input" value={f.client} onChange={(e) => setF({ ...f, client: e.target.value })}>
            <option value="">Alle</option>
            {facets.data?.clients.map((c) => <option key={c} value={c}>{c === "app" ? "NordStyr-app" : c}</option>)}</select></Field>
          <Field label="Van"><input className="input" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label="Tot en met"><input className="input" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        </div>
      </Card>
      <Card>
        {first.data && !items.length && <p className="muted">Nog niets geleverd. Koppel een AI-toepassing onder AI koppelen.</p>}
        <table><tbody>{items.map((r) => (
          <tr key={r.id}>
            <td className="mono muted">{new Date(r.at).toLocaleString("nl-NL")}</td>
            <td>{r.client}{org && <div className="muted">{r.user}</div>}</td>
            <td>{toolLabel[r.tool] ?? r.tool}{r.query && <div className="muted">“{r.query}”</div>}</td>
            <td>{r.items.length ? r.items.map((i) => (
              <div key={i.id}>{i.title
                ? <a href={`#/library/${i.id}`}>{i.title}</a>
                : <span className="muted">(niet zichtbaar voor jou)</span>}
                {i.version !== null && <span className="muted"> v{i.version}</span>}</div>))
              : <span className="muted">niets gevonden</span>}</td>
          </tr>))}</tbody></table>
        {next && <div><button className="btn btn-quiet" onClick={loadMore}>Meer laden</button></div>}
      </Card>
    </>
  );
}
