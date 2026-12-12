// Leveringslog: wat NordStyr aan welke AI-toepassing leverde, voor welke vraag en welke versies.
// Iedereen ziet zijn eigen leveringen; met audit-recht die van de hele organisatie.
import { useState } from "react";
import { api } from "../api";
import { Card, DataTable, ErrorNote, PageHead, StatusPill } from "../components/ui";
import { useApi } from "../useApi";
import { fmtDateTime, N, tr, useT } from "../i18n";

type Row = { id: string; at: string; user_id: string; user: string | null; client: string; tool: string; query: string | null;
  items: { id: string; version: number | null; title: string | null }[] };
type Page = { items: Row[]; scope: "own" | "organization"; next: string | null };
type Facets = { users: { id: string; name: string }[]; clients: string[] };

const toolLabel: Record<string, string> = {
  get_context: N("Context voor een vraag"), get_page: N("Pagina"), get_guardrails: N("Organisatiebrede kennis"),
};

export function Deliveries() {
  const t = useT();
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
  const exportCsv = () => {
    const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const lines = [[tr("Tijd"), tr("AI-toepassing"), tr("Gebruiker"), tr("Soort"), tr("Vraag"), tr("Geleverd")].join(","),
      ...items.map((r) => [r.at, r.client, r.user ?? "", toolLabel[r.tool] ? tr(toolLabel[r.tool]) : r.tool, r.query ?? "",
        r.items.map((i) => `${i.title ?? tr("(niet zichtbaar)")}${i.version !== null ? ` v${i.version}` : ""}`).join("; ")].map((v) => q(String(v))).join(","))];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    Object.assign(document.createElement("a"), { href: url, download: `${tr("leveringslog")}-${new Date().toISOString().slice(0, 10)}.csv` }).click();
    URL.revokeObjectURL(url);
  };
  return (
    <>
      <PageHead title={t("Leveringslog")} count={items.length}
        text={`${org ? t("Wat Nordstyr aan AI-toepassingen leverde, voor iedereen in de organisatie.") : t("Wat Nordstyr aan jouw AI-toepassingen leverde.")} ${t("Alleen goedgekeurde versies; titels die je niet mag lezen blijven verborgen.")}`}
        actions={<button className="btn btn-secondary" onClick={exportCsv} disabled={!items.length}>{t("Exporteren (CSV)")}</button>} />
      <ErrorNote error={error ?? first.error ?? facets.error} />
      <div className="row" role="group" aria-label={t("Filters")}>
        {org && <select className="input" aria-label={t("Gebruiker")} value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })}>
          <option value="">{t("Alle gebruikers")}</option>
          {facets.data?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>}
        <select className="input" aria-label={t("AI-toepassing")} value={f.client} onChange={(e) => setF({ ...f, client: e.target.value })}>
          <option value="">{t("Alle AI-toepassingen")}</option>
          {facets.data?.clients.map((c) => <option key={c} value={c}>{c === "app" ? t("Nordstyr-app") : c}</option>)}</select>
        <input className="input" type="date" aria-label={t("Van")} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        <input className="input" type="date" aria-label={t("Tot en met")} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
      </div>
      <DataTable label={t("Leveringen")} rows={items} rowKey={(r) => r.id}
        searchText={(r) => `${r.client} ${r.user ?? ""} ${r.query ?? ""} ${r.items.map((i) => i.title ?? "").join(" ")}`}
        filters={[{ key: "ok", label: t("Geleverd"), test: (r) => r.items.length > 0 }, { key: "none", label: t("Niets gevonden"), test: (r) => r.items.length === 0 },
          ...Object.entries(toolLabel).map(([k, l]) => ({ key: k, label: t(l), test: (r: Row) => r.tool === k }))]}
        empty={t("Nog niets geleverd. Koppel een AI-toepassing onder AI koppelen.")}
        columns={[
          { key: "at", header: t("Tijd"), render: (r) => <span className="mono muted">{fmtDateTime(r.at)}</span> },
          { key: "client", header: t("AI-toepassing"), render: (r) => <>{r.client}{org && <div className="muted">{r.user}</div>}</> },
          { key: "tool", header: t("Soort"), render: (r) => <>{toolLabel[r.tool] ? t(toolLabel[r.tool]) : r.tool}{r.query && <div className="muted">“{r.query}”</div>}</> },
          { key: "items", header: t("Geleverd"), render: (r) => r.items.length ? r.items.map((i) => (
            <div key={i.id}>{i.title ? <a href={`#/library/${i.id}`}>{i.title}</a> : <span className="muted">{t("(niet zichtbaar voor jou)")}</span>}
              {i.version !== null && <span className="muted"> v{i.version}</span>}</div>)) : <span className="muted">{t("niets gevonden")}</span> },
          { key: "st", header: t("Status"), render: (r) => r.items.length ? <StatusPill tone="ok">{t("Geleverd")}</StatusPill> : <StatusPill tone="warn">{t("Niets gevonden")}</StatusPill> },
        ]} />
      {next && <div><button className="btn btn-quiet" onClick={loadMore}>{t("Meer laden")}</button></div>}
    </>
  );
}
