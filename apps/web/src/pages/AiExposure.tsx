// Deliver > Wat AI krijgt (recht access.manage). Besluit Guus 11 dec 2026: standaard open, per koppeling dicht te zetten.
// AI krijgt wat de gebruiker mag lezen, behalve wat hier geblokkeerd is. Een koppeling op "Alleen toegestane items"
// krijgt alleen wat hier is toegestaan. Een regel geldt ook voor alles eronder. Werkt op items van elk kennismodel
// (via /v1/nodes) en op richtlijnen & bronnen.
import { useState } from "react";
import { api } from "../api";
import { Card, DataTable, ErrorNote, Field, PageHead, StatusPill, Tabs } from "../components/ui";
import { useApi } from "../useApi";
import { fmtDateTime, useT } from "../i18n";

type Client = { client_id: string; name: string | null; mode: "open" | "allowlist"; last_at: string | null };
type Rule = { id: string; item_id: string; title: string | null; client_id: string | null; role_id: string | null; role: string | null;
  effect: "block" | "allow"; note: string | null; created_at: string };
type Opt = { id: string; name: string };
type Node = { id: string; title: string; level?: string | null };
type Pick = { id: string; title: string };

const clientName = (t: (s: string) => string, cs: Client[], id: string | null) =>
  id === null ? t("Alle AI") : cs.find((c) => c.client_id === id)?.name ?? t("Onbekende AI-toepassing");

/** Kies een item: blader door de kennisbank (elk kennismodel) of kies een kast uit richtlijnen & bronnen. */
function ItemPicker({ value, onPick }: { value: Pick | null; onPick: (p: Pick | null) => void }) {
  const t = useT();
  const [path, setPath] = useState<Node[]>([]);
  const cur = path[path.length - 1];
  const nodes = useApi<Node[]>(cur ? `/v1/nodes?parent=${cur.id}` : "/v1/nodes");
  const cabinets = useApi<{ cabinets: Opt[] }>("/v1/reference/cabinets");
  if (value) return <div className="row"><strong>{value.title}</strong>
    <button type="button" className="btn btn-sm btn-quiet" onClick={() => onPick(null)}>{t("Ander item")}</button></div>;
  return (
    <div className="stack">
      <div className="row">
        <button type="button" className="btn btn-sm btn-quiet" disabled={!path.length} onClick={() => setPath([])}>{t("Kennisbank")}</button>
        {path.map((n, i) => <button key={n.id} type="button" className="btn btn-sm btn-quiet" onClick={() => setPath(path.slice(0, i + 1))}>› {n.title}</button>)}
        {cur && <button type="button" className="btn btn-sm btn-secondary" onClick={() => onPick({ id: cur.id, title: cur.title })}>{t("Kies \"{title}\"", { title: cur.title })}</button>}
      </div>
      <ul className="list">
        {(nodes.data ?? []).map((n) => <li key={n.id} className="row">
          <button type="button" className="btn btn-sm btn-quiet" onClick={() => setPath([...path, n])}>{n.level ? `${n.level}: ` : ""}{n.title} ›</button>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => onPick({ id: n.id, title: n.title })}>{t("Kies")}</button></li>)}
        {nodes.data && !nodes.data.length && <li className="muted">{t("Geen items hieronder.")}</li>}
      </ul>
      {!path.length && !!cabinets.data?.cabinets.length && <Field label={t("Of richtlijnen & bronnen")}>
        <select className="input" value="" onChange={(e) => { const c = cabinets.data!.cabinets.find((x) => x.id === e.target.value); if (c) onPick({ id: c.id, title: c.name }); }}>
          <option value="">{t("Kies een onderdeel…")}</option>
          {cabinets.data.cabinets.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></Field>}
    </div>);
}

export function AiExposure({ tab: tabParam }: { tab?: string }) {
  const t = useT();
  const tab = tabParam === "regels" ? "regels" : "koppelingen";
  const s = useApi<{ clients: Client[]; rules: Rule[] }>("/v1/ai-exposure");
  const roles = useApi<Opt[]>("/v1/admin/roles");
  const [adding, setAdding] = useState(false);
  const [item, setItem] = useState<Pick | null>(null);
  const [form, setForm] = useState({ effect: "block" as "block" | "allow", client: "", role: "", note: "" });
  const [error, setError] = useState<Error | null>(null);
  const act = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); s.reload(); } catch (e) { setError(e as Error); } };
  const clients = s.data?.clients ?? [];
  const rules = s.data?.rules ?? [];
  const save = () => act(async () => {
    await api("/v1/ai-exposure/rules", { method: "POST", body: { item_id: item!.id, effect: form.effect,
      client_id: form.client || null, role_id: form.role || null, note: form.note || null } });
    setAdding(false); setItem(null); setForm({ effect: "block", client: "", role: "", note: "" });
  });
  return (
    <div className="stack">
      <PageHead title={t("Wat AI krijgt")} text={t("AI krijgt wat de gebruiker mag lezen, behalve wat je hier blokkeert. Zet een koppeling op 'Alleen toegestane items' om alleen vrij te geven wat je kiest. Een regel geldt ook voor alles eronder; blokkeren gaat voor.")}
        actions={<button className="btn btn-primary" onClick={() => setAdding(!adding)}>{adding ? t("Annuleren") : t("+ Regel")}</button>} />
      <ErrorNote error={s.error ?? error} />
      {adding && <Card title={t("Regel toevoegen")}>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (item) save(); }}>
          <Field label={t("Item (en alles eronder)")}><ItemPicker value={item} onPick={setItem} /></Field>
          <Field label={t("Wat")}><select className="input" value={form.effect} onChange={(e) => setForm({ ...form, effect: e.target.value as "block" | "allow" })}>
            <option value="block">{t("Blokkeren: AI krijgt dit niet")}</option>
            <option value="allow">{t("Toestaan: voor koppelingen op 'Alleen toegestane items'")}</option></select></Field>
          <Field label={t("Voor welke AI")}><select className="input" value={form.client} onChange={(e) => setForm({ ...form, client: e.target.value })}>
            <option value="">{t("Alle AI-koppelingen")}</option>
            {clients.map((c) => <option key={c.client_id} value={c.client_id}>{c.name ?? t("Onbekende AI-toepassing")}</option>)}</select></Field>
          <Field label={t("Voor wie")}><select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            <option value="">{t("Iedereen")}</option>
            {(roles.data ?? []).map((r) => <option key={r.id} value={r.id}>{t("Rol: {name}", { name: r.name })}</option>)}</select></Field>
          <Field label={t("Reden (optioneel)")}><input className="input" maxLength={500} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder={t("bijv. vertrouwelijk, nog niet gecontroleerd")} /></Field>
          <div className="row"><button className="btn btn-primary" disabled={!item}>{t("Opslaan")}</button></div>
        </form>
      </Card>}
      <Tabs label={t("Wat AI krijgt")} active={tab} tabs={[
        { key: "koppelingen", label: t("Koppelingen"), count: clients.length, href: "#/ai-exposure" },
        { key: "regels", label: t("Regels"), count: rules.length, href: "#/ai-exposure/regels" }]} />
      {tab === "koppelingen" && <Card>
        {s.data && <DataTable label={t("AI-koppelingen")} rows={clients} rowKey={(c) => c.client_id}
          empty={t("Nog geen AI-koppelingen. Een koppeling verschijnt hier zodra ze voor het eerst context ophaalt (zie AI koppelen).")}
          searchText={(c) => c.name ?? ""}
          columns={[
            { key: "name", header: t("Koppeling"), render: (c) => <strong>{c.name ?? t("Onbekende AI-toepassing")}</strong> },
            { key: "last", header: t("Laatst geleverd"), render: (c) => <span className="muted">{c.last_at ? fmtDateTime(c.last_at) : "–"}</span> },
            { key: "mode", header: t("Krijgt"), render: (c) => <select className="input" aria-label={t("Wat {name} krijgt", { name: c.name ?? t("deze koppeling") })} value={c.mode}
                onChange={(e) => act(() => api(`/v1/ai-exposure/clients/${c.client_id}`, { method: "PUT", body: { mode: e.target.value } }))}>
                <option value="open">{t("Alles wat de gebruiker mag lezen")}</option>
                <option value="allowlist">{t("Alleen toegestane items")}</option></select> },
            { key: "rules", header: t("Regels"), render: (c) => <span className="muted">{t("{own} eigen, {all} voor alle AI", { own: rules.filter((r) => r.client_id === c.client_id).length, all: rules.filter((r) => r.client_id === null).length })}</span> }]} />}
      </Card>}
      {tab === "regels" && <Card>
        {s.data && <DataTable label={t("Regels")} rows={rules} rowKey={(r) => r.id} empty={t("Geen regels: AI krijgt alles wat de gebruiker mag lezen.")}
          searchText={(r) => `${r.title ?? ""} ${r.role ?? ""} ${r.note ?? ""} ${clientName(t, clients, r.client_id)}`}
          filters={[{ key: "block", label: t("Geblokkeerd"), test: (r) => r.effect === "block" }, { key: "allow", label: t("Toegestaan"), test: (r) => r.effect === "allow" }]}
          columns={[
            { key: "item", header: t("Item"), render: (r) => r.title ? <strong>{r.title}</strong> : <span className="muted">{t("Item dat je zelf niet mag lezen")}</span> },
            { key: "effect", header: t("Regel"), render: (r) => r.effect === "block" ? <StatusPill tone="bad">{t("Geblokkeerd")}</StatusPill> : <StatusPill tone="ok">{t("Toegestaan")}</StatusPill> },
            { key: "client", header: t("Voor AI"), render: (r) => clientName(t, clients, r.client_id) },
            { key: "role", header: t("Voor wie"), render: (r) => r.role ? t("Rol: {name}", { name: r.role }) : t("Iedereen") },
            { key: "note", header: t("Reden"), render: (r) => <span className="muted">{r.note}</span> }]}
          rowActions={(r) => [{ label: t("Verwijderen"), danger: true, onClick: () => act(() => api(`/v1/ai-exposure/rules/${r.id}`, { method: "DELETE" })) }]} />}
      </Card>}
    </div>
  );
}
