// Eigenaar (mens) en uitvoerder (collega of AI-agent) van een onderdeel, als labels. Geërfd = "via <niveau>".
import type { People, Person } from "../api";

export const personLabel = (p: Person) => `${p.name ?? "onbekend"}${p.kind === "agent" ? " (AI)" : ""}`;

export function PeopleTags({ people }: { people?: People }) {
  if (!people) return null;
  const { owner, performer } = people;
  return (
    <>
      {owner && <span className="tag tag-plain" title={owner.via ? `Geërfd van ${owner.via}` : undefined}>
        eigenaar: {owner.name ?? "onbekend"}{owner.via ? ` · via ${owner.via}` : ""}</span>}
      {performer
        ? <span className={`tag ${performer.kind === "agent" ? "tag-ai" : "tag-plain"}`} title={performer.via ? `Geërfd van ${performer.via}` : undefined}>
            uitvoerder: {personLabel(performer)}{performer.via ? ` · via ${performer.via}` : ""}</span>
        : <span className="tag tag-line">geen uitvoerder</span>}
    </>
  );
}
