// Organisatie: afdelingen (boom) en niveaus (rang 1 = hoogst).
import { useState, type ReactElement } from "react";
import { api } from "../api";
import { Card, ErrorNote } from "../components/ui";
import { useApi } from "../useApi";

type Dept = { id: string; parent_id: string | null; name: string };
type Level = { id: string; name: string; rank: number };

export function Structure() {
  const depts = useApi<Dept[]>("/v1/admin/departments");
  const levels = useApi<Level[]>("/v1/admin/levels");
  const [error, setError] = useState<Error | null>(null);
  const [dName, setDName] = useState(""); const [dParent, setDParent] = useState("");
  const [lName, setLName] = useState(""); const [lRank, setLRank] = useState(5);
  const call = async (path: string, method: string, body?: unknown, after?: () => void) => {
    try { await api(path, { method, body }); after?.(); } catch (e) { setError(e as Error); }
  };
  const root = depts.data?.find((d) => !d.parent_id);
  const tree = (parent: string | null, depth: number): ReactElement[] => (depts.data ?? []).filter((d) => d.parent_id === parent).flatMap((d) => [
    <div key={d.id}><span style={{ paddingLeft: depth * 20 }}>{d.name}</span>
      <button className="btn btn-sm btn-quiet" onClick={() => confirm(`Afdeling "${d.name}" verwijderen?\n\nSub-afdelingen en bibliotheekitems gaan naar de bovenliggende afdeling. Roltoewijzingen en toegang op deze afdeling vervallen. Het auditlog bewaart alles.`)
        && call(`/v1/admin/departments/${d.id}`, "DELETE", undefined, depts.reload)}>Verwijderen</button></div>,
    ...tree(d.id, depth + 1)]);
  return (
    <>
      <div className="head"><h1>Organisatie</h1></div>
      <ErrorNote error={error ?? depts.error} />
      <div className="grid2">
        <Card title="Afdelingen">
          <div className="list">{tree(null, 0)}</div>
          <div className="row">
            <select className="input" value={dParent} onChange={(e) => setDParent(e.target.value)} aria-label="Onder afdeling">
              {depts.data?.map((d) => <option key={d.id} value={d.id}>onder {d.name}</option>)}</select>
            <input className="input" placeholder="Nieuwe afdeling" value={dName} onChange={(e) => setDName(e.target.value)} aria-label="Afdeling" />
            <button className="btn btn-primary" disabled={!dName.trim()} onClick={() => call("/v1/admin/departments", "POST",
              { name: dName, parent_id: dParent || root?.id }, () => { setDName(""); depts.reload(); })}>Toevoegen</button>
          </div>
        </Card>
        <Card title="Niveaus">
          <div className="list">{levels.data?.map((l) => (
            <div key={l.id}><span><span className="mono muted">{l.rank}</span> {l.name}</span>
              <button className="btn btn-sm btn-quiet" onClick={() => confirm(`Niveau "${l.name}" verwijderen?\n\nMensen met dit niveau gaan naar het eerstvolgende lagere niveau, bibliotheekitems naar het eerstvolgende hogere niveau (zo ziet niemand meer dan eerst). Het auditlog bewaart alles.`)
                && call(`/v1/admin/levels/${l.id}`, "DELETE", undefined, levels.reload)}>Verwijderen</button></div>))}</div>
          <div className="row">
            <input className="input" placeholder="Naam" value={lName} onChange={(e) => setLName(e.target.value)} aria-label="Niveau" />
            <input className="input" type="number" min={1} style={{ width: 80 }} value={lRank} onChange={(e) => setLRank(Number(e.target.value))} aria-label="Rang" />
            <button className="btn btn-primary" disabled={!lName.trim()} onClick={() => call("/v1/admin/levels", "POST",
              { name: lName, rank: lRank }, () => { setLName(""); levels.reload(); })}>Toevoegen</button>
          </div>
          <p className="muted">Rang 1 is het hoogste niveau. Hogere niveaus zien wat lagere zien, tenzij een pagina dat uitsluit.</p>
        </Card>
        <LevelTypes />
      </div>
    </>
  );
}

type LevelType = { id: string; name: string; position: number; is_fixed: boolean };

// Indeling van de bibliotheek: namen van de lagen (bijv. Kast, Boek, Hoofdstuk). Positie 1 = bovenste laag.
function LevelTypes() {
  const types = useApi<LevelType[]>("/v1/library/level-types");
  const [error, setError] = useState<Error | null>(null);
  const [name, setName] = useState("");
  const next = (types.data?.reduce((m, t) => Math.max(m, t.position), 0) ?? 0) + 1;
  const call = async (path: string, method: string, body?: unknown) => {
    try { await api(path, { method, body }); setName(""); types.reload(); } catch (e) { setError(e as Error); }
  };
  return (
    <Card title="Indeling bibliotheek">
      <ErrorNote error={error ?? types.error} />
      <div className="list">{types.data?.map((t) => (
        <div key={t.id}><span>{t.position}. {t.name}</span>
          {!t.is_fixed && <button className="btn btn-sm btn-quiet" onClick={() => confirm(`Laag "${t.name}" verwijderen?\n\nItems in deze laag krijgen de laag erboven (of eronder). De inhoud blijft staan. Het auditlog bewaart alles.`)
            && call(`/v1/library/level-types/${t.id}`, "DELETE")}>Verwijderen</button>}</div>))}</div>
      <div className="row">
        <input className="input" placeholder={next === 1 ? "Bijv. Kast" : "Bijv. Boek"} value={name} onChange={(e) => setName(e.target.value)} aria-label="Laag" />
        <button className="btn btn-primary" disabled={!name.trim()} onClick={() => call("/v1/library/level-types", "POST", { name, position: next })}>Toevoegen</button>
      </div>
      <p className="muted">Laag {next} wordt toegevoegd. De bovenste laag (1) heet in de bibliotheek een kast.</p>
    </Card>
  );
}
