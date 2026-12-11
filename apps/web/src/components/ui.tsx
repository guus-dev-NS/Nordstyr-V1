import type { ReactNode } from "react";

export const Card = ({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) => (
  <section className="card stack">
    {(title || actions) && <div className="head">{title && <h2>{title}</h2>}{actions}</div>}
    {children}
  </section>
);

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="field"><span>{label}</span>{children}</label>
);

export const ErrorNote = ({ error }: { error: Error | null }) =>
  error ? <div className="notice notice-error" role="alert">{error.message === "not_found" ? "Niet gevonden of geen toegang." : error.message}</div> : null;

const statusLabel = { draft: "Concept", proposed: "Voorstel", published: "Goedgekeurd", superseded: "Vervangen", rejected: "Afgewezen" } as const;
export const StatusTag = ({ status }: { status: keyof typeof statusLabel }) => (
  <span className={`tag ${status === "published" ? "tag-ok" : status === "proposed" ? "tag-revise" : "tag-line"}`}>{statusLabel[status]}</span>
);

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
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className={`progress tone-${toneOf(pct)}`}>
      <span className="progress-head">{href ? <a href={href}>{label}</a> : <span>{label}</span>}<b>{pct}%</b></span>
      <span className="bar-track" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <span className="bar-fill" style={{ width: `${pct}%` }} />{norm && <span className="bar-norm" title="Norm 80%" />}</span>
      <small>{done} van {total}{note ? <> · {note}</> : null}</small>
    </div>);
}
