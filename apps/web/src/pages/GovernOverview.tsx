// Overzicht Govern: wat wacht op eigenaren en hoe ver is de kennisbank klaar voor AI?
// Per afdeling en pagina, nooit per persoon. Eén lees-endpoint dat al op rechten gefilterd is.
import { Card, DataTable, ErrorNote, Kpi, PageHead, StatusPill, toneCount, toneOf } from "../components/ui";
import { useState } from "react";
import { api } from "../api";
import { N, fmtDate, tr, useT } from "../i18n";
import { useApi } from "../useApi";

type Finding = { kind: "gap" | "outdated" | "conflict" | "guideline"; node_id: string; title: string; rationale: string; node_title: string | null; proposal: { version: number } | null };
type Analysis = { summary: string; findings: Finding[]; pages: number; model: string | null };

/** Analyseer met AI: Govern-AI leest de gepubliceerde kennis; wijzigingen komen alleen als voorstel binnen. Niets wordt bewaard. */
function useAnalyze(onDone?: () => void) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Analysis | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const run = async () => {
    setBusy(true); setErr(null); setRes(null);
    try { setRes(await api<Analysis>("/v1/govern/analyze", { method: "POST", body: {} })); }
    catch (e) { setErr(e as Error); }
    finally { setBusy(false); onDone?.(); }
  };
  return { busy, res, err, run, clear: () => { setRes(null); setErr(null); } };
}

function AnalyzeStrip({ a }: { a: ReturnType<typeof useAnalyze> }) {
  const t = useT();
  const { res, err } = a;
  if (!res && !err) return null;
  if (err) {
    const noModel = (err as { status?: number }).status === 503;
    return (
      <div className="ci tone-warn" role="alert" data-flag={t("Analyse")}>
        <span>{noModel ? <>{t("Er is nog geen Govern-model ingesteld.")} <a href="#/admin/ai-model">{t("Kies er een bij Instellingen > AI-model")}</a>.</> : t(err.message)}</span>
        <button className="btn btn-sm btn-secondary" onClick={a.clear}>{t("Sluiten")}</button>
      </div>);
  }
  const n = (k: Finding["kind"]) => res!.findings.filter((f) => f.kind === k).length;
  const made = res!.findings.filter((f) => f.proposal).length;
  const word: Record<Finding["kind"], [string, string]> = { gap: [N("{n} hiaat"), N("{n} hiaten")], outdated: [N("{n} verouderd"), N("{n} verouderd")], conflict: [N("{n} tegenstrijdigheid"), N("{n} tegenstrijdigheden")], guideline: [N("{n} afwijking van richtlijn"), N("{n} afwijkingen van richtlijnen")] };
  const parts = (Object.keys(word) as Finding["kind"][]).filter((k) => n(k)).map((k) => t(word[k][n(k) === 1 ? 0 : 1], { n: n(k) }));
  return (
    <div className="ci tone-ok" role="status" data-flag={t("Analyse")}>
      <span>{res!.findings.length === 0 ? res!.summary : <><strong>{t("Analyse klaar:")}</strong> {parts.join(" · ")} · {t(made === 1 ? "{n} voorstel aangemaakt" : "{n} voorstellen aangemaakt", { n: made })}</>}</span>
      <span style={{ display: "flex", gap: 8 }}>{res!.findings.length > 0 && <a className="btn btn-sm btn-primary" href="#/proposals">{t("Naar Voorstellen")}</a>}<button className="btn btn-sm btn-secondary" onClick={a.clear}>{t("Sluiten")}</button></span>
    </div>);
}

type Ov = {
  waiting: { id: string; title: string; version: number; created_at: string }[];
  review_due: { id: string; title: string; due_at: string }[];
  items: { label: string; total: number; ready: number };
  gaps: { id: string; title: string; path: string | null }[];
  groups: { id: string; title: string; total: number; ready: number }[];
};

const date = fmtDate;

export function GovernOverview({ filter }: { filter?: string }) {
  const t = useT();
  const o = useApi<Ov>("/v1/overview/govern");
  const d = o.data;
  const an = useAnalyze(o.reload);
  const pct = d && d.items.total ? Math.round((d.items.ready / d.items.total) * 100) : null;
  const attention = d ? d.waiting.length + d.review_due.length + d.gaps.length : 0;
  return (
    <div className="stack">
      <PageHead title={t("Govern")} text={t("Wat wacht op eigenaren en hoe ver is de kennisbank klaar voor AI? Per afdeling en pagina.")}
        actions={<><button className="btn btn-primary" onClick={an.run} disabled={an.busy}
          title={t("AI zoekt hiaten, verouderde tekst, tegenstrijdigheden en afwijkingen van richtlijnen. Wijzigingen komen als voorstel in Voorstellen; er wordt niets gepubliceerd.")}>{an.busy ? t("Analyseren…") : `✦ ${t("Analyseer met AI")}`}</button></>} />
      <ErrorNote error={o.error} />
      <AnalyzeStrip a={an} />
      {d && <>
        <div className="kpis">
          <Kpi label={t("Wachten op jou")} value={d.waiting.length} pill={d.waiting.length ? t("beoordeel") : t("niets open")} sub={t("voorstellen")} tone={toneCount(d.waiting.length)} href="#/proposals" />
          <Kpi label={t("Review verlopen")} value={d.review_due.length} pill={d.review_due.length ? t("actie nodig") : t("op tijd")} sub={t("pagina's")} tone={toneCount(d.review_due.length, true)} href="#/govern/review" />
          <Kpi label={t("Klaar voor AI")} value={pct === null ? "–" : `${pct}%`} pill={t("{done} van {total}", { done: d.items.ready, total: d.items.total })}
            sub={d.items.total - d.items.ready ? t("{n} taken zonder versie", { n: d.items.total - d.items.ready }) : t("alle taken gepubliceerd")}
            tone={pct === null ? "neutral" : toneOf(pct)} href="#/govern/gaps" />
        </div>
        {filter === "review" && <Card title={t("Review verlopen")}>{d.review_due.length === 0 ? <p className="muted">{t("Geen pagina's met verlopen review.")}</p> :
          <div className="list att">{d.review_due.map((p) => <div className="ci tone-bad" data-flag={t("Verlopen")} key={p.id}><span>{p.title}<span className="muted"> · {t("sinds {date}", { date: date(p.due_at) })}</span></span>
            <a className="btn btn-sm btn-secondary" href={`#/library/${p.id}`}>{t("Open")}</a></div>)}</div>}</Card>}
        {filter === "gaps" && <Card title={t("Taken zonder versie")}>{d.gaps.length === 0 ? <p className="muted">{t("Alle taken hebben een gepubliceerde versie.")}</p> :
          <div className="list att">{d.gaps.map((p) => <div className="ci tone-warn" data-flag={t("Zonder versie")} key={p.id}><span>{p.title}{p.path && <span className="muted"> · {p.path}</span>}</span>
            <a className="btn btn-sm btn-secondary" href={`#/library/${p.id}`}>{t("Open")}</a></div>)}</div>}</Card>}
        <div className="grid2">
          <Card title={t("Klaar voor AI per afdeling")}>
            <DataTable label="Klaar voor AI per afdeling" rows={d.groups} rowKey={(k) => k.id} empty={t("Nog geen afdelingen met taken.")}
              columns={[
                { key: "t", header: t("Afdeling"), render: (k) => <a href={`#/library/${k.id}`}>{k.title}</a> },
                { key: "n", header: t("Taken klaar"), render: (k) => t("{done} van {total}", { done: k.ready, total: k.total }) },
                { key: "p", header: t("Klaar"), render: (k) => { const p = k.total ? Math.round((k.ready / k.total) * 100) : 0; return <StatusPill tone={toneOf(p)}>{p}%</StatusPill>; } },
              ]} />
          </Card>
          <Card title={t("Heeft aandacht nodig")}>
            {attention === 0 ? <p className="muted">{t("Niets dat aandacht nodig heeft.")}</p> : (
              <div className="list att">
                {d.waiting.map((p) => (
                  <div className="ci tone-warn" data-flag={t("Nieuw")} key={`w${p.id}${p.version}`}>
                    <span>{t("Nieuw voorstel: {title}", { title: p.title })}<span className="muted"> · {date(p.created_at)}</span></span>
                    <a className="btn btn-sm btn-primary" href={`#/proposals/${p.id}/${p.version}`}>{t("Beoordeel")}</a>
                  </div>))}
                {d.review_due.map((p) => (
                  <div className="ci tone-bad" data-flag={t("Verlopen")} key={`r${p.id}`}>
                    <span>{t("Review verlopen: {page}", { page: p.title })}<span className="muted"> · {t("sinds {date}", { date: date(p.due_at) })}</span></span>
                    <a className="btn btn-sm btn-secondary" href={`#/library/${p.id}`}>{t("Open")}</a>
                  </div>))}
                {d.gaps.map((p) => (
                  <div className="ci tone-warn" data-flag={t("Zonder versie")} key={`g${p.id}`}>
                    <span>{t("Taak zonder gepubliceerde versie: {title}", { title: p.title })}{p.path && <span className="muted"> · {p.path}</span>}</span>
                    <a className="btn btn-sm btn-secondary" href={`#/library/${p.id}`}>{t("Open")}</a>
                  </div>))}
              </div>)}
          </Card>
        </div>
      </>}
    </div>);
}
