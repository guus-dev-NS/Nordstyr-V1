// Startpagina: de kennisbol als eye-catcher met de vraagbalk erin, daaronder drie persoonlijke tegels
// (wacht op jou / kennis op orde / gebruikt door AI). Alles persoonlijk en al op rechten gefilterd; geen organisatietotalen.
import type { Me } from "../api";
import { Kpi, Progress, toneCount, toneOf } from "../components/ui";
import { N, useT } from "../i18n";
import { useApi } from "../useApi";
import { SphereStage } from "./SecondBrain";

type MyNumbers = {
  waiting: { proposals: number; reviews: number };
  health: { total: number; ok: number; unwritten: number; overdue: number; gaps: { id: string; title: string }[] };
  delivered: { days: number; now: number; before: number };
};

const greeting = () => { const h = new Date().getHours(); return h < 12 ? N("Goedemorgen") : h < 18 ? N("Goedemiddag") : N("Goedenavond"); };
const I = ({ d }: { d: string }) => <svg className="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d={d} /></svg>;
const IC = {
  wait: "M8 2.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11zM8 5v3.2l2 1.3",
  ok: "M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4zM5.8 8l1.5 1.5L10.5 6",
  ai: "M8 2.5l1.4 3.1 3.1 1.4-3.1 1.4L8 11.5 6.6 8.4 3.5 7l3.1-1.4z",
};

export function Home() {
  const t = useT();
  const me = useApi<Me>("/v1/me");
  const first = (me.data?.display_name ?? "").split(" ")[0];
  return (
    <div className="home stack">
      <h1 className="home-greet">{t(greeting())}{first ? `, ${first}` : ""}</h1>
      <SphereStage compact />
      <Tiles />
    </div>
  );
}

function Tiles() {
  const t = useT();
  const m = useApi<MyNumbers>("/v1/overview/me");
  const d = m.data?.waiting ? m.data : undefined;
  const wait = d ? d.waiting.proposals + d.waiting.reviews : 0;
  const pct = d && d.health.total ? Math.round((d.health.ok / d.health.total) * 100) : null;
  const diff = d ? d.delivered.now - d.delivered.before : 0;
  return (
    <div className="kpis kpis3">
      <Kpi label={t("Wacht op jou")} icon={<I d={IC.wait} />} value={d ? wait : "–"} tone={d ? toneCount(wait) : "neutral"}
        pill={d ? (wait ? t("beoordeel") : t("alles bij")) : undefined}
        sub={d ? (wait ? t("{p} voorstellen en {r} reviews", { p: d.waiting.proposals, r: d.waiting.reviews }) : t("Niets dat op jou wacht.")) : undefined} href="#/proposals" />
      <Kpi label={t("Kennis op orde")} icon={<I d={IC.ok} />} value={pct === null ? "–" : `${pct}%`} tone={pct === null ? "neutral" : toneOf(pct)}
        sub={d && d.health.total === 0 ? t("Je bent nog geen eigenaar van taken.") : undefined} href="#/govern">
        {d && d.health.total > 0 && <Progress label={t("Gepubliceerd en actueel")} done={d.health.ok} total={d.health.total}
          note={d.health.unwritten ? t("{n} taken nog te beschrijven", { n: d.health.unwritten }) : d.health.overdue ? t("{n} reviews verlopen", { n: d.health.overdue }) : undefined} />}
      </Kpi>
      <Kpi label={t("Gebruikt door AI")} icon={<I d={IC.ai} />} value={d ? d.delivered.now : "–"} tone={d && d.delivered.now === 0 ? "warn" : "neutral"}
        pill={d ? (diff === 0 ? t("gelijk aan vorige week") : diff > 0 ? t("+{n} t.o.v. vorige week", { n: diff }) : t("{n} t.o.v. vorige week", { n: diff })) : undefined}
        sub={d ? t("keer jouw kennis geleverd, laatste {n} dagen", { n: d.delivered.days }) : undefined} href="#/deliveries" />
    </div>);
}
