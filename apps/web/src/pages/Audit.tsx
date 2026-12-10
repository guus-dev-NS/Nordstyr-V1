// Audit trail: wie wijzigde wat en wanneer. Filteren op onderdeel, persoon en periode; exporteren als CSV.
import { Fragment, useState } from "react";
import { api, download } from "../api";
import { Card, ErrorNote, Field } from "../components/ui";
import { useApi } from "../useApi";

type Item = { id: string; at: string; action: string; table: string; object_id: string | null; actor: string | null;
  changed: string[]; before: Record<string, unknown> | null; after: Record<string, unknown> | null };
type Facets = { tables: string[]; actors: { id: string; name: string }[] };

const tableLabel: Record<string, string> = {
  "app.tenants": "Organisatie-instellingen", "app.users": "Gebruikers", "app.groups": "Groepen", "app.group_members": "Groepsleden",
  "app.departments": "Afdelingen", "app.org_levels": "Niveaus", "app.roles": "Rollen", "app.role_permissions": "Rolrechten",
  "app.user_roles": "Roltoewijzingen", "app.tenant_modules": "Modules", "app.tenant_identity_providers": "Inlogkoppelingen",
  "gov_library.level_types": "Indeling bibliotheek", "gov_library.nodes": "Bibliotheek: kasten en pagina's",
  "gov_library.node_versions": "Bibliotheek: versies", "gov_library.grants": "Bibliotheek: zichtbaarheid",
  "gov_library.version_sources": "Bibliotheek: importbestanden",
};
const actionLabel: Record<string, string> = { insert: "toegevoegd", update: "gewijzigd", delete: "verwijderd" };
export const labelOf = (t: string) => tableLabel[t] ?? t;

export function Audit() {
  const facets = useApi<Facets>("/v1/audit/facets");
  const [f, setF] = useState({ table: "", actor: "", from: "", to: "" });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const first = useApi<{ items: Item[]; next: string | null }>(`/v1/audit${qs ? `?${qs}` : ""}`);
  const [more, setMore] = useState<{ qs: string; items: Item[]; next: string | null } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const extra = more?.qs === qs ? more : null;
  const items = [...(first.data?.items ?? []), ...(extra?.items ?? [])];
  const next = extra ? extra.next : first.data?.next;
  const loadMore = async () => {
    try {
      const r = await api<{ items: Item[]; next: string | null }>(`/v1/audit?${qs}${qs ? "&" : ""}before=${next}`);
      setMore({ qs, items: [...(extra?.items ?? []), ...r.items], next: r.next });
    } catch (e) { setError(e as Error); }
  };
  const exportCsv = () => download(`/v1/audit?${qs}${qs ? "&" : ""}format=csv`, `audit-${new Date().toISOString().slice(0, 10)}.csv`).catch(setError);
  return (
    <>
      <div className="head"><h1>Audit trail</h1>
        <button className="btn btn-secondary" onClick={exportCsv}>Exporteren (CSV)</button></div>
      <p className="muted">Elke wijziging wordt automatisch vastgelegd en kan niet worden aangepast of gewist. Inhoud van pagina's is hier afgeschermd; je ziet wel dát en wanneer die wijzigde.</p>
      <ErrorNote error={error ?? first.error ?? facets.error} />
      <Card>
        <div className="row">
          <Field label="Onderdeel"><select className="input" value={f.table} onChange={(e) => setF({ ...f, table: e.target.value })}>
            <option value="">Alles</option>
            {facets.data?.tables.map((t) => <option key={t} value={t}>{labelOf(t)}</option>)}</select></Field>
          <Field label="Door"><select className="input" value={f.actor} onChange={(e) => setF({ ...f, actor: e.target.value })}>
            <option value="">Iedereen</option>
            {facets.data?.actors.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
          <Field label="Van"><input className="input" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label="Tot en met"><input className="input" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        </div>
      </Card>
      <Card>
        {first.data && !items.length && <p className="muted">Geen wijzigingen gevonden.</p>}
        <table><tbody>{items.map((i) => (
          <Fragment key={i.id}>
            <tr onClick={() => setOpen(open === i.id ? null : i.id)} style={{ cursor: "pointer" }}>
              <td className="mono muted">{new Date(i.at).toLocaleString("nl-NL")}</td>
              <td>{labelOf(i.table)} <span className="muted">{actionLabel[i.action] ?? i.action}</span></td>
              <td className="muted">{i.changed.length ? i.changed.join(", ") : ""}</td>
              <td>{i.actor ?? <span className="muted">systeem</span>}</td>
            </tr>
            {open === i.id && <tr><td colSpan={4}>
              <div className="grid2">
                <div><div className="muted">Voor</div><pre className="codeblock">{i.before ? JSON.stringify(i.before, null, 2) : "—"}</pre></div>
                <div><div className="muted">Na</div><pre className="codeblock">{i.after ? JSON.stringify(i.after, null, 2) : "—"}</pre></div>
              </div></td></tr>}
          </Fragment>))}</tbody></table>
        {next && <div><button className="btn btn-quiet" onClick={loadMore}>Meer laden</button></div>}
      </Card>
    </>
  );
}
