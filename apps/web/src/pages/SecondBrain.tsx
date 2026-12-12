// Kaart: de kennisgraaf als bol. Vraagbalk erboven, antwoordkaart met bronnen ernaast.
// De pagina kent alleen het graafcontract (src/graph); de voorkant is te vervangen in src/graph/index.ts.
import { Suspense, useEffect, useMemo, useState } from "react";
import { GraphView, graphSource, type GraphAnswer, type GraphData } from "../graph";
import { useT } from "../i18n";

const LEGEND = [["policy", "Beleid & strategie"], ["department", "Afdeling"], ["process", "Proces"], ["task", "Taak"], ["step", "Stap"], ["guideline", "Richtlijnen & bronnen"]] as const;

export const SecondBrain = () => <SphereStage />;

/** Bol + vraagbalk + antwoordkaart. `compact` = lagere scène (startpagina). */
export function SphereStage({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const [data, setData] = useState<GraphData | null>(null);
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState<GraphAnswer | null>(null);
  const [miss, setMiss] = useState(false);
  const [showCard, setShowCard] = useState(false);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const [pulse, setPulse] = useState<{ id: string; n: number } | null>(null);
  useEffect(() => { void graphSource.load().then(setData); }, []);
  const byId = useMemo(() => new Map((data?.nodes ?? []).map((n) => [n.id, n])), [data]);
  const highlight = useMemo(() => answer?.used ?? null, [answer]);
  // De kaart verschijnt als het pad is opgelicht (net als de mock): ~170 ms per knoop.
  useEffect(() => {
    setShowCard(false);
    if (!answer) return;
    const id = window.setTimeout(() => setShowCard(true), answer.used.length * 170 + 500);
    return () => window.clearTimeout(id);
  }, [answer]);

  const ask = async (text: string) => {
    if (!text.trim()) return;
    const a = await graphSource.ask(text);
    setMiss(!a); setAnswer(a);
  };
  const reset = () => { setAnswer(null); setMiss(false); setQ(""); };
  const hovered = hover ? byId.get(hover.id) : null;

  return (
    <div className={compact ? "sphere sphere-compact" : "sphere"} data-asked={answer ? "yes" : "no"}>
      <div className="sphere-top">
        <form className="sphere-bar" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Stel een vraag aan je bedrijf…")} aria-label={t("Vraag")} autoComplete="off" />
          <button className="btn btn-sm btn-primary" type="submit">{t("Vraag")}</button>
        </form>
        <div className="sphere-chips">
          {graphSource.suggestions().map((s) => <button key={s} type="button" className="sphere-chip" aria-pressed={answer?.question === s}
            onClick={() => { setQ(t(s)); void ask(s); }}>{t(s)}</button>)}
        </div>
      </div>
      <div className="sphere-stage">
        {data ? <Suspense fallback={<p className="sphere-note" role="status">{t("Kaart laden…")}</p>}>
          <GraphView data={data} highlight={highlight} pulse={pulse} onHover={setHover} /></Suspense>
          : <p className="sphere-note" role="status">{t("Kaart laden…")}</p>}
        <ul className="sphere-legend" aria-label={t("Legenda")}>
          {LEGEND.map(([k, label]) => <li key={k}><span className="dot" style={{ background: `var(--ns-graph-${k})` }} />{t(label)}</li>)}
          <li><span className="dot" style={{ background: "var(--ns-graph-hidden)" }} />{t("Geen toegang (anoniem)")}</li>
        </ul>
        <p className="sphere-note">{t("Voorbeeldgegevens. Beweeg over een punt voor de naam.")}</p>
        {hover && hovered && <div className="sphere-tip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
          {hovered.title ?? t("Geen toegang")}
          <i>{hovered.title ? t(LEGEND.find(([k]) => k === hovered.kind)?.[1] ?? "Overig") : t("Anoniem punt. Titel en inhoud blijven verborgen.")}</i></div>}
        {(miss || (answer && showCard)) && <aside className="sphere-card" aria-live="polite">
          <button className="sphere-x" aria-label={t("Sluiten")} onClick={reset}>×</button>
          {miss ? <><div className="eyebrow">{t("Voorbeeld")}</div><h2>{t("Deze vraag zit niet in de demo")}</h2><p>{t("Kies een van de voorbeeldvragen bij de balk.")}</p></>
            : answer && <>
              <div className="eyebrow">{t("Antwoord uit de bol")}</div><h2>{t(answer.title)}</h2>
              <ol>{answer.steps.map((s) => <li key={s}>{t(s)}</li>)}</ol>
              <h3>{t("Bronnen ({n}), allemaal opgelicht in de bol", { n: answer.sources.length })}</h3>
              <div className="sphere-src">{answer.sources.map((id) => <button key={id} type="button" onClick={() => setPulse({ id, n: (pulse?.n ?? 0) + 1 })}>
                <span className="dot" style={{ background: `var(--ns-graph-${byId.get(id)?.kind ?? "other"})` }} />{byId.get(id)?.title}</button>)}</div>
              {answer.hiddenCount > 0 && <p className="sphere-foot"><span className="dot" style={{ background: "var(--ns-graph-hidden)" }} />
                {t("{n} bron valt buiten jouw rechten. Die is niet gebruikt en niet zichtbaar gemaakt.", { n: answer.hiddenCount })}</p>}
            </>}
        </aside>}
      </div>
    </div>
  );
}
