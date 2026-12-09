// Capture: kennis vastleggen. Nu alleen zelf schrijven; importeren en koppelingen volgen (fase 1).
export function Capture() {
  return (
    <div className="stack">
      <h1>Kennis vastleggen</h1>
      <div className="card">
        <h2>Zelf schrijven</h2>
        <p className="muted">Maak een pagina in de bibliotheek en schrijf de kennis direct uit. Na goedkeuring gaat ze naar je AI-toepassingen.</p>
        <a className="btn btn-primary" href="#/library">Naar de bibliotheek</a>
      </div>
      <div className="card">
        <h2>Documenten importeren</h2>
        <p className="muted">Binnenkort: upload bestaande documenten. NordStyr zet ze om naar concepten die je beoordeelt voor publicatie.</p>
      </div>
    </div>
  );
}
