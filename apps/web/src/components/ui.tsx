import { useState, type ReactNode } from "react";
import { N, useT } from "../i18n";

export const Card = ({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) => (
  <section className="card stack">
    {(title || actions) && <div className="head">{title && <h2>{title}</h2>}{actions}</div>}
    {children}
  </section>
);

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="field"><span>{label}</span>{children}</label>
);

export function ErrorNote({ error }: { error: Error | null }) {
  const t = useT();
  return error ? <div className="notice notice-error" role="alert">{error.message === "not_found" ? t("Niet gevonden of geen toegang.") : t(error.message)}</div> : null;
}

const statusLabel = { draft: N("Concept"), proposed: N("Voorstel"), published: N("Goedgekeurd"), superseded: N("Vervangen"), rejected: N("Afgewezen") } as const;
export function StatusTag({ status }: { status: keyof typeof statusLabel }) {
  const t = useT();
  return <span className={`tag ${status === "published" ? "tag-ok" : status === "proposed" ? "tag-revise" : "tag-line"}`}>{t(statusLabel[status])}</span>;
}

// Stoplicht (besluit Guus 11 dec 2026): groen >= 80%, oranje 50-79%, rood < 50%. Kleuren staan in tokens.css.
export type Tone = "ok" | "warn" | "bad" | "neutral";
export const toneOf = (pct: number): Tone => pct >= 80 ? "ok" : pct >= 50 ? "warn" : "bad";
/** Aantal waarvan 0 goed is: 0 = groen, anders oranje (of rood met bad). */
export const toneCount = (n: number, bad = false): Tone => n === 0 ? "ok" : bad ? "bad" : "warn";
// Echte icoontjes (zelfde stijl als de iconenbalk); neutrale tegels tonen alleen een icoon als de pagina er een meegeeft.
const GLYPH: Record<Tone, ReactNode> = {
  ok: <svg className="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8" /></svg>,
  warn: <svg className="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v6M8 12v.5" /></svg>,
  bad: <svg className="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v6M8 12v.5" /></svg>,
  neutral: null,
};

export function Kpi({ label, value, sub, tone = "neutral", pill, href, icon, children }:
  { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; pill?: ReactNode; href?: string; icon?: ReactNode; children?: ReactNode }) {
  const body = <>
    <span className="kpi-top"><span>{label}</span>{(icon ?? GLYPH[tone]) && <span className="badge" aria-hidden="true">{icon ?? GLYPH[tone]}</span>}</span>
    <div className="tile-n">{value}</div>
    {pill !== undefined ? <span className="pill">{pill}</span> : null}
    {sub !== undefined ? <span className="muted">{sub}</span> : null}
    {children}</>;
  const cls = `card tile kpi tone-${tone}`;
  return href ? <a className={cls} href={href}>{body}</a> : <section className={cls}>{body}</section>;
}

/** Voortgangsbalk met percentage en stoplichtkleur. */
export function Progress({ label, done, total, href, note, norm }: { label: string; done: number; total: number; href?: string; note?: ReactNode; norm?: boolean }) {
  const t = useT();
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className={`progress tone-${toneOf(pct)}`}>
      <span className="progress-head">{href ? <a href={href}>{label}</a> : <span>{label}</span>}<b>{pct}%</b></span>
      <span className="bar-track" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <span className="bar-fill" style={{ width: `${pct}%` }} />{norm && <span className="bar-norm" title={t("Norm 80%")} />}</span>
      <small>{t("{done} van {total}", { done, total })}{note ? <> · {note}</> : null}</small>
    </div>);
}

/** Statuspil volgens de kleurregels (PR 114): groen/oranje/rood alleen voor echte status, anders neutraal. */
export const StatusPill = ({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) =>
  <span className={`pill tone-${tone}`}>{children}</span>;

/** Paginakop: titel + korte tekst links, teller/pil naast de titel, acties rechtsboven. */
export function PageHead({ title, text, count, pill, actions }:
  { title: ReactNode; text?: ReactNode; count?: number; pill?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div className="page-head-main">
        <h1>{title}{count !== undefined && <span className="ct">{count}</span>}{pill}</h1>
        {text && <p className="muted">{text}</p>}
      </div>
      {actions && <div className="page-head-actions">{actions}</div>}
    </header>);
}

export type TabItem = { key: string; label: ReactNode; href?: string; count?: number };
/** Tabs: met href zijn het links (route), zonder href knoppen (onSelect). */
export function Tabs({ tabs, active, onSelect, label = "Pagina" }:
  { tabs: TabItem[]; active: string; onSelect?: (key: string) => void; label?: string }) {
  const t = useT();
  return (
    <nav className="tabs" aria-label={t(label)}>
      {tabs.map((x) => {
        const cur = x.key === active ? "page" : undefined;
        const body = <>{x.label}{x.count !== undefined && <span className="ct">{x.count}</span>}</>;
        return x.href
          ? <a key={x.key} className="tab" href={x.href} aria-current={cur}>{body}</a>
          : <button key={x.key} type="button" className="tab" aria-current={cur} onClick={() => onSelect?.(x.key)}>{body}</button>;
      })}
    </nav>);
}

export type RowAction = { label: string; onClick?: () => void; href?: string; danger?: boolean };
export type Column<T> = { key: string; header: string; render: (row: T) => ReactNode };
export type TableFilter<T> = { key: string; label: string; test: (row: T) => boolean };

/** Tabel met zoeken, filterchips, ⋯-rijmenu en resultaatteller. Zoeken en filteren gebeuren lokaal. */
export function DataTable<T>({ rows, columns, rowKey, searchText, filters = [], rowActions, empty, label = "Tabel" }: {
  rows: T[]; columns: Column<T>[]; rowKey: (row: T) => string;
  searchText?: (row: T) => string; filters?: TableFilter<T>[];
  rowActions?: (row: T) => RowAction[]; empty?: ReactNode; label?: string;
}) {
  const t = useT();
  const [q, setQ] = useState("");
  const [on, setOn] = useState<string | null>(null);
  const f = filters.find((x) => x.key === on);
  const needle = q.trim().toLowerCase();
  const shown = rows.filter((r) => (!f || f.test(r)) && (!needle || !searchText || searchText(r).toLowerCase().includes(needle)));
  return (
    <div className="data-table stack">
      {(searchText || filters.length > 0) && <div className="dt-bar">
        {searchText && <input type="search" className="input dt-search" placeholder={t("Zoeken")} aria-label={t("Zoek in {label}", { label: t(label) })} value={q} onChange={(e) => setQ(e.target.value)} />}
        {filters.length > 0 && <div className="chips" role="group" aria-label={t("Filter")}>
          {filters.map((x) => <button key={x.key} type="button" className="chip" aria-pressed={on === x.key} onClick={() => setOn(on === x.key ? null : x.key)}>{x.label}</button>)}
        </div>}
        <span className="muted dt-count" role="status">{shown.length === rows.length ? t("{n} resultaten", { n: rows.length }) : t("{done} van {total}", { done: shown.length, total: rows.length })}</span>
      </div>}
      {shown.length === 0 ? <p className="muted">{empty ?? t("Niets gevonden.")}</p> :
        <table aria-label={t(label)}>
          <thead><tr>{columns.map((c) => <th key={c.key} scope="col">{c.header}</th>)}{rowActions && <th scope="col"><span className="sr-only">{t("Acties")}</span></th>}</tr></thead>
          <tbody>{shown.map((r) => {
            const acts = rowActions?.(r) ?? [];
            return <tr key={rowKey(r)}>
              {columns.map((c) => <td key={c.key}>{c.render(r)}</td>)}
              {rowActions && <td className="dt-act">{acts.length > 0 && <details className="menu flow-menu" onClick={(e) => { if ((e.target as HTMLElement).closest("button,a")) e.currentTarget.removeAttribute("open"); }}>
                <summary className="btn btn-quiet btn-sm" aria-label={t("Meer acties: {name}", { name: rowKey(r) })}>⋯</summary>
                <div className="flow-menu-pop" role="menu">{acts.map((a) => a.href
                  ? <a key={a.label} role="menuitem" className={`flow-mi${a.danger ? " flow-mi-bad" : ""}`} href={a.href}>{a.label}</a>
                  : <button key={a.label} type="button" role="menuitem" className={`flow-mi${a.danger ? " flow-mi-bad" : ""}`} onClick={a.onClick}>{a.label}</button>)}</div>
              </details>}</td>}
            </tr>;
          })}</tbody>
        </table>}
    </div>);
}
