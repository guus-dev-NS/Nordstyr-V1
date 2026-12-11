// Mensen & rechten: gebruikers, rollen en rechten, afdelingen en niveaus op één pagina.
import { Roles } from "./Roles";
import { Structure } from "./Structure";
import { Users } from "./Users";

export function People({ id }: { id?: string }) {
  return (
    <div className="stack">
      <section className="stack"><h2>Gebruikers</h2><Users id={id} /></section>
      <section className="stack"><h2>Rollen en rechten</h2><Roles /></section>
      <details className="stack"><summary><h2 style={{ display: "inline" }}>Afdelingen en niveaus</h2></summary><Structure /></details>
    </div>
  );
}
