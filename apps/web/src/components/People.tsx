// Eigenaar (mens) en uitvoerder (collega of AI-agent) van een onderdeel, als labels. Geërfd = "via <niveau>".
import type { People, Person } from "../api";
import { tr, useT } from "../i18n";

export const personLabel = (p: Person) => `${p.name ?? tr("onbekend")}${p.kind === "agent" ? " (AI)" : ""}`;

export function PeopleTags({ people }: { people?: People }) {
  const t = useT();
  if (!people) return null;
  const { owner, performer } = people;
  return (
    <>
      {owner && <span className="tag tag-plain" title={owner.via ? t("Geërfd van {via}", { via: owner.via }) : undefined}>
        {t("eigenaar: {name}", { name: owner.name ?? t("onbekend") })}{owner.via ? ` · ${t("via {via}", { via: owner.via })}` : ""}</span>}
      {performer
        ? <span className={`tag ${performer.kind === "agent" ? "tag-ai" : "tag-plain"}`} title={performer.via ? t("Geërfd van {via}", { via: performer.via }) : undefined}>
            {t("uitvoerder: {name}", { name: personLabel(performer) })}{performer.via ? ` · ${t("via {via}", { via: performer.via })}` : ""}</span>
        : <span className="tag tag-line">{t("geen uitvoerder")}</span>}
    </>
  );
}
