// Meldingenbel in de topbalk: aantal ongelezen, lijst bij openen. De API levert alleen wat deze gebruiker mag zien.
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { N, fmtDateTime, useT } from "../i18n";
import { useApi } from "../useApi";

type Note = { kind: "proposal_new" | "review_due" | "proposal_approved" | "proposal_rejected"; node_id: string | null; title: string | null;
  version: number; at: string; detail: string | null; actor: string | null; unread: boolean };
type Feed = { items: Note[]; unread: number };

const text = (n: Note, t: ReturnType<typeof useT>) => {
  const page = n.title ?? t("een pagina");
  return ({
    proposal_new: t("{actor} stelde een wijziging voor op {page}", { actor: n.actor ?? t("Iemand"), page }),
    review_due: t("Review verlopen: {page}", { page }),
    proposal_approved: t("Je voorstel voor {page} is goedgekeurd", { page }),
    proposal_rejected: t("Je voorstel voor {page} is afgewezen", { page }),
  })[n.kind];
};
const group: Record<Note["kind"], string> = { proposal_new: N("Wacht op jou"), review_due: N("Review verlopen"), proposal_approved: N("Besluiten"), proposal_rejected: N("Besluiten") };
const groupOrder = [N("Wacht op jou"), N("Review verlopen"), N("Besluiten")];
const tone: Record<Note["kind"], string> = { proposal_new: "warn", review_due: "bad", proposal_approved: "ok", proposal_rejected: "bad" };
const action: Record<Note["kind"], string> = { proposal_new: N("Beoordelen"), review_due: N("Bekijken"), proposal_approved: N("Openen"), proposal_rejected: N("Openen") };
const target = (n: Note) => n.node_id ? (n.kind === "proposal_new" ? `#/proposals/${n.node_id}/${n.version}` : `#/library/${n.node_id}`) : undefined;

export function Bell() {
  const t = useT();
  const feed = useApi<Feed>("/v1/notifications");
  const [open, setOpen] = useState(false);
  const [cleared, setCleared] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const unread = cleared ? 0 : feed.data?.unread ?? 0;
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  // Hoofdnavigatie ververst de lijst; nieuwe meldingen verschijnen bij de volgende keer openen of laden.
  function toggle() {
    if (!open) { feed.reload(); setCleared(false); }
    else if (feed.data?.unread) { setCleared(true); api("/v1/notifications/seen", { method: "POST" }).catch(() => {}); }
    setOpen(!open);
  }
  const unreadNow = cleared ? 0 : feed.data?.unread ?? 0;
  function markAll() { setCleared(true); api("/v1/notifications/seen", { method: "POST" }).catch(() => {}); }
  // Module governance uit of geen toegang: geen bel.
  if (feed.error) return null;
  return (
    <div className="bell" ref={ref}>
      <button className="btn btn-sm btn-quiet bell-btn" onClick={toggle} aria-expanded={open} aria-haspopup="true"
        aria-label={unread > 0 ? t("Meldingen, {n} ongelezen", { n: unread }) : t("Meldingen")}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2a4 4 0 0 0-4 4c0 3-1.5 4-1.5 4h11S12 9 12 6a4 4 0 0 0-4-4zM6.5 12.5a1.5 1.5 0 0 0 3 0" /></svg>
        {unread > 0 && <span className="count">{unread}</span>}
      </button>
      {open && (
        <div className="bell-pop card" role="region" aria-label={t("Meldingen")}>
          {unreadNow > 0 && <div className="bell-head"><button className="btn btn-quiet btn-sm" onClick={markAll}>{t("Alles gelezen")}</button></div>}
          {!feed.data ? <p className="muted">{t("Laden…")}</p>
            : feed.data.items.length === 0 ? <p className="muted">{t("Geen meldingen.")}</p>
            : groupOrder.map((g) => {
              const items = feed.data!.items.filter((n) => group[n.kind] === g);
              return items.length === 0 ? null : (
                <section key={g}>
                  <h3 className="bell-group">{t(g)}</h3>
                  <ul>{items.map((n, i) => {
                    const href = target(n);
                    return (
                      <li key={i} className={`tone-${tone[n.kind]}${n.unread ? " unread" : ""}`}>
                        <span className="bell-dot" aria-hidden="true" />
                        <div className="bell-body"><span>{text(n, t)}</span>
                          {n.detail && <span className="muted">{t("Reden: {detail}", { detail: n.detail })}</span>}
                          <span className="muted">{fmtDateTime(n.at)}</span></div>
                        {href && <a className="btn btn-sm" href={href} onClick={() => setOpen(false)}>{t(action[n.kind])}</a>}
                      </li>);
                  })}</ul>
                </section>);
            })}
        </div>)}
    </div>
  );
}
