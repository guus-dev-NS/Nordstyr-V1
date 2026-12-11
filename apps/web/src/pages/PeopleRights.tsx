// Mensen & rechten: tabs Gebruikers | Rollen | Afdelingen, acties rechtsboven in de kop.
import { useState } from "react";
import { PageHead, Tabs } from "../components/ui";
import { Roles } from "./Roles";
import { Structure } from "./Structure";
import { Users } from "./Users";

export function People({ id }: { id?: string }) {
  const tab = id === "rollen" || id === "afdelingen" ? id : "gebruikers";
  const [adding, setAdding] = useState(false);
  return (
    <div className="stack">
      <PageHead title="Mensen & rechten" text="Wie mag wat, per afdeling en niveau."
        actions={tab === "rollen" ? <button className="btn btn-primary" aria-label="Nieuwe rol" onClick={() => setAdding(!adding)}>{adding ? "Annuleren" : "+ Rol"}</button> : undefined} />
      <Tabs label="Mensen & rechten" active={tab} tabs={[
        { key: "gebruikers", label: "Gebruikers", href: "#/admin/people" },
        { key: "rollen", label: "Rollen", href: "#/admin/people/rollen" },
        { key: "afdelingen", label: "Afdelingen", href: "#/admin/people/afdelingen" }]} />
      {tab === "gebruikers" && <Users id={id} />}
      {tab === "rollen" && <Roles adding={adding} onDone={() => setAdding(false)} />}
      {tab === "afdelingen" && <Structure />}
    </div>
  );
}
