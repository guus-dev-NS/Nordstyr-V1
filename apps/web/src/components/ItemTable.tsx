// Kennisbank-lijst als tabel: zoeken, filters (niveau, afdeling, status, eigenaar), aantal resultaten en kolommen.
import { useMemo, useState } from "react";
import type { Item } from "../api";
import { N, fmtDateNum, tr, useT } from "../i18n";
import { levelLabel } from "../methodology";

const STATUS = {
  published: [N("Goedgekeurd"), "ok"], review_due: [N("Review verlopen"), "warn"], proposed: [N("Voorstel wacht"), "warn"], draft: [N("Nog niet goedgekeurd"), "neutral"],
} as const;

export function ItemStatus({ item }: { item: Item }) {
  const t = useT();
  const [label, tone] = STATUS[item.status ?? "draft"];
  return <span className={`pill tone-${tone}`}>{t(label)}{item.status === "published" && item.version ? ` v${item.version}` : ""}</span>;
}

export const ago = (iso?: string) => {
  if (!iso) return "";
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return d <= 0 ? tr("vandaag") : d === 1 ? tr("gisteren") : d < 30 ? tr("{n} dagen geleden", { n: d }) : fmtDateNum(iso);
};

function Filter({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
  const t = useT();
  if (options.length < 2) return null;
  return (
    <select className="input" aria-label={t(label)} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t("{label}: alle", { label: t(label) })}</option>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>);
}

export function ItemTable({ items, empty }: { items: Item[]; empty?: string }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [f, setF] = useState({ level: "", department: "", status: "", owner: "" });
  const set = (k: keyof typeof f) => (v: string) => setF((o) => ({ ...o, [k]: v }));
  const uniq = (get: (i: Item) => string | null | undefined) => [...new Set(items.map(get).filter((x): x is string => !!x))].sort();
  const stat = (i: Item) => t(STATUS[i.status ?? "draft"][0]);
  const rows = useMemo(() => items.filter((i) =>
    (!q || i.title.toLowerCase().includes(q.toLowerCase())) && (!f.level || i.level === f.level) && (!f.department || i.department === f.department)
    && (!f.status || stat(i) === f.status) && (!f.owner || i.owner === f.owner)), [items, q, f]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className="stack">
      <div className="toolbar">
        <input className="input grow" type="search" placeholder={t("Zoek op titel")} aria-label={t("Zoek op titel")} value={q} onChange={(e) => setQ(e.target.value)} />
        <Filter label="Niveau" value={f.level} options={uniq((i) => i.level)} onChange={set("level")} />
        <Filter label="Afdeling" value={f.department} options={uniq((i) => i.department)} onChange={set("department")} />
        <Filter label="Status" value={f.status} options={uniq(stat)} onChange={set("status")} />
        <Filter label="Eigenaar" value={f.owner} options={uniq((i) => i.owner)} onChange={set("owner")} />
      </div>
      <p className="muted" aria-live="polite">{t(rows.length === 1 ? "{n} resultaat" : "{n} resultaten", { n: rows.length })}</p>
      {!rows.length ? <p className="muted">{items.length ? t("Geen resultaten met deze filters.") : empty ?? t("Nog niets zichtbaar.")}</p> : (
        <div className="card tbl-wrap"><table className="tbl">
          <thead><tr><th>{t("Titel")}</th><th>{t("Niveau")}</th><th>{t("Afdeling")}</th><th>{t("Status")}</th><th>{t("Eigenaar")}</th><th>{t("Bijgewerkt")}</th></tr></thead>
          <tbody>{rows.map((i) => (
            <tr key={i.id}>
              <td><a href={`#/library/${i.id}`}>{i.title}</a></td>
              <td>{i.level && <span className="tag tag-plain">{levelLabel(i.level)}</span>}</td>
              <td className="muted">{i.department ?? "–"}</td>
              <td><ItemStatus item={i} /></td>
              <td>{i.owner ?? <span className="muted">–</span>}</td>
              <td className="muted">{ago(i.updated_at)}</td>
            </tr>))}</tbody>
        </table></div>)}
    </section>);
}
