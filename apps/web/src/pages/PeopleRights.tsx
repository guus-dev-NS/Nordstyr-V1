// Mensen & rechten: tabs Gebruikers | Rollen | Afdelingen, acties rechtsboven in de kop.
import { useState } from "react";
import { PageHead, Tabs } from "../components/ui";
import { useT } from "../i18n";
import { Roles } from "./Roles";
import { Structure } from "./Structure";
import { Users } from "./Users";

export function People({ id }: { id?: string }) {
  const tab = id === "rollen" || id === "afdelingen" ? id : "gebruikers";
  const t = useT();
  const [adding, setAdding] = useState(false);
  return (
    <div className="stack">
      <PageHead title={t("Mensen & rechten")} text={t("Wie mag wat, per afdeling en niveau.")}
        actions={tab === "gebruikers" ? <button className="btn btn-primary" aria-label={t("Gebruiker toevoegen")} onClick={() => setAdding(!adding)}>{adding ? t("Annuleren") : t("+ Gebruiker")}</button> : tab === "rollen" ? <button className="btn btn-primary" aria-label={t("Nieuwe rol")} onClick={() => setAdding(!adding)}>{adding ? t("Annuleren") : t("+ Rol")}</button> : undefined} />
      <Tabs label="Mensen & rechten" active={tab} tabs={[
        { key: "gebruikers", label: t("Gebruikers"), href: "#/admin/people" },
        { key: "rollen", label: t("Rollen"), href: "#/admin/people/rollen" },
        { key: "afdelingen", label: t("Afdelingen"), href: "#/admin/people/afdelingen" }]} />
      {tab === "gebruikers" && <Users id={id} adding={adding} onDone={() => setAdding(false)} />}
      {tab === "rollen" && <Roles adding={adding} onDone={() => setAdding(false)} />}
      {tab === "afdelingen" && <Structure />}
    </div>
  );
}
