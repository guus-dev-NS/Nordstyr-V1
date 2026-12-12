// Audit trail: wie wijzigde wat en wanneer. Filteren op onderdeel, persoon en periode; exporteren als CSV.
import { useState } from "react";
import { api, download } from "../api";
import { Card, DataTable, ErrorNote, PageHead } from "../components/ui";
import { N, fmtDateTime, tr, useT } from "../i18n";
import { useApi } from "../useApi";

type Item = { id: string; at: string; action: string; table: string; object_id: string | null; actor: string | null;
  changed: string[]; before: Record<string, unknown> | null; after: Record<string, unknown> | null };
type Facets = { tables: string[]; actors: { id: string; name: string }[] };

const tableLabel: Record<string, string> = {
  "app.tenants": N("Organisatie-instellingen"), "app.users": N("Gebruikers"), "app.groups": N("Groepen"), "app.group_members": N("Groepsleden"),
  "app.departments": N("Afdelingen"), "app.org_levels": N("Niveaus"), "app.roles": N("Rollen"), "app.role_permissions": N("Rolrechten"),
  "app.user_roles": N("Roltoewijzingen"), "app.tenant_modules": N("Modules"), "app.tenant_identity_providers": N("Inlogkoppelingen"),
  "gov_library.level_types": N("Indeling kennisbank"), "gov_library.nodes": N("Kennisbank: afdelingen en pagina's"),
  "gov_library.node_versions": N("Kennisbank: versies"), "gov_library.grants": N("Kennisbank: zichtbaarheid"),
  "gov_library.version_sources": N("Kennisbank: importbestanden"), "gov_library.import_proposals": N("Kennisbank: importvoorstellen"),
  "app.deliveries": N("Leveringslog"), "app.notification_state": N("Meldingen gezien"),
};
const fieldLabel: Record<string, string> = {
  name: N("naam"), position: N("volgorde"), title: N("titel"), status: N("status"), sort_key: N("volgorde"), owner_id: N("eigenaar"), department_id: N("afdeling"),
  email: N("e-mail"), display_name: N("naam"), active: N("actief"), content: N("inhoud"), description: N("omschrijving"), proposal_status: N("status"), source_name: N("bestandsnaam"), version: N("versie"), review_due: N("herzieningsdatum"), visibility: N("zichtbaarheid"),
};
const fieldOf = (c: string) => tr(fieldLabel[c] ?? c.replace(/_/g, " "));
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
const actionLabel: Record<string, string> = { insert: N("toegevoegd"), update: N("gewijzigd"), delete: N("verwijderd") };
export const labelOf = (k: string) => tr(tableLabel[k] ?? (k.split(".").pop() ?? k).replace(/_/g, " "));

export function Audit() {
  const t = useT();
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
  const groups = group(items);
  const openGroup = groups.find((g) => g.key === open);
  return (
    <>
      <PageHead title={t("Audit trail")} count={groups.length}
        text={t("Elke wijziging wordt automatisch vastgelegd en kan niet worden aangepast of gewist. Inhoud van pagina's is afgeschermd; je ziet wel dát en wanneer die wijzigde.")}
        actions={<button className="btn btn-secondary" onClick={exportCsv}>{t("Exporteren (CSV)")}</button>} />
      <ErrorNote error={error ?? first.error ?? facets.error} />
      <div className="row" role="group" aria-label={t("Filters")}>
        <select className="input" aria-label={t("Onderdeel")} value={f.table} onChange={(e) => setF({ ...f, table: e.target.value })}>
          <option value="">{t("Alle onderdelen")}</option>
          {facets.data?.tables.map((k) => <option key={k} value={k}>{labelOf(k)}</option>)}</select>
        <select className="input" aria-label={t("Door")} value={f.actor} onChange={(e) => setF({ ...f, actor: e.target.value })}>
          <option value="">{t("Iedereen")}</option>
          {facets.data?.actors.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        <input className="input" type="date" aria-label={t("Van")} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        <input className="input" type="date" aria-label={t("Tot en met")} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
      </div>
      <DataTable label="Wijzigingen" rows={groups} rowKey={(g) => g.key}
        searchText={(g) => `${labelOf(g.items[0].table)} ${g.items[0].actor ?? t("systeem")} ${g.changed.map(fieldOf).join(" ")}`}
        filters={Object.entries(actionLabel).map(([k, l]) => ({ key: k, label: (tl => tl[0].toUpperCase() + tl.slice(1))(t(l)), test: (g: Group) => g.items[0].action === k }))}
        empty={t("Geen wijzigingen gevonden.")}
        rowActions={(g) => [{ label: open === g.key ? t("Verberg details") : t("Toon details"), onClick: () => setOpen(open === g.key ? null : g.key) }]}
        columns={[
          { key: "at", header: t("Tijd"), render: (g) => <span className="mono muted">{fmtDateTime(g.items[0].at)}</span> },
          { key: "what", header: t("Onderdeel"), render: (g) => <>{labelOf(g.items[0].table)} <span className="muted">{t(actionLabel[g.items[0].action] ?? g.items[0].action)}</span>
            {g.items.length > 1 && <> <span className="tag tag-line">{g.items.length}×</span></>}</> },
          { key: "chg", header: t("Velden"), render: (g) => <span className="muted">{g.changed.map(fieldOf).join(", ")}</span> },
          { key: "who", header: t("Door"), render: (g) => g.items[0].actor ?? <span className="muted">{t("systeem")}</span> },
        ]} />
      {openGroup && <Card title={t("Details: {name}", { name: labelOf(openGroup.items[0].table) })}>
        {openGroup.items.map((x) => <div key={x.id} className="grid2">
          <div><div className="muted">{t("Voor")}</div><pre className="codeblock">{x.before ? JSON.stringify(x.before, null, 2) : "—"}</pre></div>
          <div><div className="muted">{t("Na")}</div><pre className="codeblock">{x.after ? JSON.stringify(x.after, null, 2) : "—"}</pre></div>
        </div>)}
      </Card>}
      {next && <div><button className="btn btn-quiet" onClick={loadMore}>{t("Meer laden")}</button></div>}
    </>
  );
}
