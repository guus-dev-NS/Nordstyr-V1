// Zichtbaarheid per afdeling, boek of pagina (eigenaar): wie mag lezen, voorstellen doen of beheren,
// overerving van boven aan/uit, en wie het nu werkelijk ziet. De database rekent het effect uit.
import { useState } from "react";
import { api, type Agent, type People } from "../api";
import { Card, ErrorNote, Field } from "../components/ui";
import { N, useT } from "../i18n";
import { useApi } from "../useApi";

type Opt = { id: string; name: string };
type Directory = { users: Opt[]; groups: Opt[]; roles: Opt[]; departments: Opt[]; levels: (Opt & { rank: number })[] };
type Grant = { id: string; subject_type: Subject; subject_id: string; permission: Perm; min_level_rank: number | null };
type Subject = "user" | "group" | "role" | "department";
type Perm = "read" | "contribute" | "own";
type NodeCfg = { owner_user_id: string | null; performer_user_id: string | null; performer_agent_id: string | null; people?: People; inherit: boolean; visible_upward: boolean; department_id: string | null; org_level_id: string | null; parent_id: string | null };

const subjectLabel: Record<Subject, string> = { user: N("Persoon"), group: N("Groep"), role: N("Rol"), department: N("Afdeling") };
const permLabel: Record<Perm, string> = { read: N("Lezen"), contribute: N("Voorstellen doen"), own: N("Beheren") };
const listOf = (d: Directory, k: Subject) => ({ user: d.users, group: d.groups, role: d.roles, department: d.departments })[k];

export function Visibility({ id, inline, onSaved }: { id: string; inline?: boolean; onSaved: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(!!inline);
  const base = `/v1/library/nodes/${id}`;
  const node = useApi<NodeCfg>(open ? base : null);
  const grants = useApi<Grant[]>(open ? `${base}/grants` : null);
  const audience = useApi<{ user_id: string; name: string; permission: Perm }[]>(open ? `${base}/audience` : null);
  const dir = useApi<Directory>(open ? "/v1/directory" : null);
  const agents = useApi<{ agents: Agent[] }>(open ? "/v1/agents" : null);
  const [add, setAdd] = useState<{ type: Subject; subject: string; perm: Perm; rank: string }>({ type: "department", subject: "", perm: "read", rank: "" });
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  if (!open) return <div><button className="btn btn-quiet" onClick={() => setOpen(true)}>{t("Zichtbaarheid")}</button></div>;
  const refresh = () => { node.reload(); grants.reload(); audience.reload(); onSaved(); };
  const act = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); refresh(); } catch (e) { setError(e as Error); } };
  const patch = (b: Partial<NodeCfg>) => act(() => api(base, { method: "PATCH", body: b }));
  const d = dir.data;
  const nameOf = (g: Grant) => d ? listOf(d, g.subject_type).find((o) => o.id === g.subject_id)?.name ?? t("onbekend") : "…";
  const n = node.data;
  const options = d ? listOf(d, add.type) : [];
  const grant = () => act(async () => {
    await api(`${base}/grants`, { method: "POST", body: { subject_type: add.type, subject_id: add.subject || options[0]?.id,
      permission: add.perm, min_level_rank: add.type === "department" && add.rank ? Number(add.rank) : null } });
    setAdd({ ...add, subject: "" });
  });
  const aud = audience.data ?? [];
  return (
    <Card title={t("Zichtbaarheid")} actions={inline ? undefined : <button className="btn btn-sm btn-quiet" onClick={() => setOpen(false)}>{t("Sluiten")}</button>}>
      <ErrorNote error={error ?? node.error ?? grants.error ?? dir.error} />
      {n && d && (
        <div className="stack">
          <Field label={t("Eigenaar (mens, keurt goed)")}><select className="input" value={n.owner_user_id ?? ""} onChange={(e) => act(async () => {
            // Overdragen: je verliest zelf het beheer (tenzij via rol of toekenning), dus pagina opnieuw laden.
            await api(base, { method: "PATCH", body: { owner_user_id: e.target.value } }); window.location.reload();
          })}>
            {!n.owner_user_id && <option value="" disabled>{n.people?.owner ? t("{name} (via {via})", { name: n.people.owner.name ?? "", via: n.people.owner.via ?? "" }) : t("Erft van boven")}</option>}
            {d.users.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
          {/* Uitvoerder: wie het werk doet, een collega of een AI-agent. Geeft geen rechten. */}
          <Field label={t("Uitvoerder (collega of AI-agent)")}><select className="input"
            value={n.performer_agent_id ? `agent:${n.performer_agent_id}` : n.performer_user_id ? `user:${n.performer_user_id}` : ""}
            onChange={(e) => { const [kind, pid] = e.target.value.split(":"); act(() => api(base, { method: "PATCH",
              body: { performer: e.target.value ? { kind, id: pid } : null } })); }}>
            <option value="">{n.parent_id ? `${t("Erft van boven")}${n.people?.performer?.via ? `: ${t("{name} (via {via})", { name: n.people.performer.name ?? "", via: n.people.performer.via })}` : ""}` : t("Niet ingesteld")}</option>
            <optgroup label={t("Collega's")}>{d.users.map((o) => <option key={o.id} value={`user:${o.id}`}>{o.name}</option>)}</optgroup>
            <optgroup label={t("AI-agents")}>{(agents.data?.agents ?? []).filter((a) => a.status === "active" || a.id === n.performer_agent_id)
              .map((a) => <option key={a.id} value={`agent:${a.id}`}>{a.name}{a.status === "retired" ? ` (${t("buiten dienst")})` : ""}</option>)}</optgroup>
          </select></Field>
          {agents.data && !agents.data.agents.length && <p className="muted">{t("Nog geen AI-agents. Een beheerder voegt ze toe onder Instellingen, AI-agents.")}</p>}
          <div className="row">
            {<Field label={t("Afdeling")}><select className="input" value={n.department_id ?? ""} onChange={(e) => patch({ department_id: e.target.value || null })}>
              {n.parent_id && <option value="">{t("Erft van boven")}</option>}
              {d.departments.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>}
            <Field label={t("Niveau (en hoger)")}><select className="input" value={n.org_level_id ?? ""} onChange={(e) => patch({ org_level_id: e.target.value || null })}>
              <option value="">{n.parent_id ? t("Erft van boven") : t("Alle niveaus")}</option>
              {d.levels.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
          </div>
          <label className="row"><input type="checkbox" checked={n.inherit} onChange={(e) => patch({ inherit: e.target.checked })} />
            <span>{t("Toegang van de bovenliggende laag erven")}<div className="muted">{t("Uit: alleen wat hier is ingesteld telt, ook voor eigenaarschap van boven.")}</div></span></label>
          <label className="row"><input type="checkbox" checked={n.visible_upward} onChange={(e) => patch({ visible_upward: e.target.checked })} />
            <span>{t("Hogere niveaus mogen meelezen")}<div className="muted">{t("Uit: alleen het ingestelde niveau zelf ziet dit.")}</div></span></label>

          <h3>{t("Extra toegang")}</h3>
          {!grants.data?.length && <p className="muted">{t("Geen extra toegang. Zichtbaarheid volgt de rollen per afdeling en niveau.")}</p>}
          <table><tbody>{grants.data?.map((g) => (
            <tr key={g.id}>
              <td>{t(subjectLabel[g.subject_type])}: {nameOf(g)}{g.min_level_rank ? <span className="muted"> ({t("vanaf {name}", { name: d.levels.find((l) => l.rank === g.min_level_rank)?.name ?? t("niveau {n}", { n: g.min_level_rank }) })})</span> : null}</td>
              <td><span className="tag tag-plain">{t(permLabel[g.permission])}</span></td>
              <td style={{ textAlign: "right" }}><button className="btn btn-sm btn-quiet" onClick={() => act(() => api(`${base}/grants/${g.id}`, { method: "DELETE" }))}>{t("Intrekken")}</button></td>
            </tr>))}</tbody></table>
          <div className="row">
            <select className="input" aria-label={t("Soort")} value={add.type} onChange={(e) => setAdd({ ...add, type: e.target.value as Subject, subject: "", rank: "" })}>
              {(Object.keys(subjectLabel) as Subject[]).map((k) => <option key={k} value={k}>{t(subjectLabel[k])}</option>)}</select>
            <select className="input" aria-label={t("Wie")} value={add.subject} onChange={(e) => setAdd({ ...add, subject: e.target.value })}>
              {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
            {add.type === "department" && <select className="input" aria-label={t("Vanaf niveau")} value={add.rank} onChange={(e) => setAdd({ ...add, rank: e.target.value })}>
              <option value="">{t("Alle niveaus")}</option>
              {d.levels.map((l) => <option key={l.id} value={l.rank}>{t("vanaf {name}", { name: l.name })}</option>)}</select>}
            <select className="input" aria-label={t("Recht")} value={add.perm} onChange={(e) => setAdd({ ...add, perm: e.target.value as Perm })}>
              {(Object.keys(permLabel) as Perm[]).map((p) => <option key={p} value={p}>{t(permLabel[p])}</option>)}</select>
            <button className="btn btn-primary" disabled={!options.length} onClick={grant}>{t("Toekennen")}</button>
          </div>

          <h3>{t(aud.length === 1 ? "Nu zichtbaar voor {n} persoon" : "Nu zichtbaar voor {n} personen", { n: aud.length })}</h3>
          <div className="row">{(showAll ? aud : aud.slice(0, 12)).map((a) => (
            <span key={a.user_id} className={`tag ${a.permission === "read" ? "tag-line" : "tag-plain"}`}>{a.name}{a.permission !== "read" ? ` · ${t(permLabel[a.permission]).toLowerCase()}` : ""}</span>))}
            {aud.length > 12 && !showAll && <button className="btn btn-sm btn-quiet" onClick={() => setShowAll(true)}>{t("Alle {n} tonen", { n: aud.length })}</button>}</div>
        </div>
      )}
    </Card>
  );
}
