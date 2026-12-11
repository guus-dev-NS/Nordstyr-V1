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
  "gov_library.version_sources": "Bibliotheek: importbestanden", "gov_library.import_proposals": "Bibliotheek: importvoorstellen",
  "app.deliveries": "Leveringslog", "app.notification_state": "Meldingen gezien",
};
const fieldLabel: Record<string, string> = {
  name: "naam", position: "volgorde", title: "titel", status: "status", sort_key: "volgorde", owner_id: "eigenaar", department_id: "afdeling",
  email: "e-mail", display_name: "naam", active: "actief", content: "inhoud", description: "omschrijving", proposal_status: "status", source_name: "bestandsnaam", version: "versie", review_due: "herzieningsdatum", visibility: "zichtbaarheid",
};
const fieldOf = (c: string) => fieldLabel[c] ?? c.replace(/_/g, " ");
// Meerdere wijzigingen van dezelfde persoon aan hetzelfde onderdeel binnen enkele seconden = één handeling.
type Group = { key: string; items: Item[]; changed: string[] };
function group(items: Item[]): Group[] {
  const out: Group[] = [];
  for (const i of items) {
    const g = out[out.length - 1], h = g?.items[0];
    if (g && h && h.table === i.table && h.action === i.action && h.actor === i.actor && Math.abs(+new Date(h.at) - +new Date(i.at)) <= 3000) {
      g.items.push(i); for (const c of i.changed) if (!g.changed.includes(c)) g.changed.push(c);
    } else out.push({ key: i.id, items: [i], changed: [...i.changed] });
  }
  return out;
}
const actionLabel: Record<string, string> = { insert: "toegevoegd", update: "gewijzigd", delete: "verwijderd" };
export const labelOf = (t: string) => tableLabel[t] ?? (t.split(".").pop() ?? t).replace(/_/g, " ");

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
        <table><tbody>{group(items).map((g) => { const i = g.items[0]; return (
          <Fragment key={g.key}>
            <tr onClick={() => setOpen(open === g.key ? null : g.key)} style={{ cursor: "pointer" }}>
              <td className="mono muted">{new Date(i.at).toLocaleString("nl-NL")}</td>
              <td>{labelOf(i.table)} <span className="muted">{actionLabel[i.action] ?? i.action}</span>
                {g.items.length > 1 && <> <span className="tag tag-line">{g.items.length}×</span></>}</td>
              <td className="muted">{g.changed.map(fieldOf).join(", ")}</td>
              <td>{i.actor ?? <span className="muted">systeem</span>}</td>
            </tr>
            {open === g.key && g.items.map((x) => <tr key={x.id}><td colSpan={4}>
              <div className="grid2">
                <div><div className="muted">Voor</div><pre className="codeblock">{x.before ? JSON.stringify(x.before, null, 2) : "—"}</pre></div>
                <div><div className="muted">Na</div><pre className="codeblock">{x.after ? JSON.stringify(x.after, null, 2) : "—"}</pre></div>
              </div></td></tr>)}
          </Fragment>); })}</tbody></table>
        {next && <div><button className="btn btn-quiet" onClick={loadMore}>Meer laden</button></div>}
      </Card>
    </>
  );
}
