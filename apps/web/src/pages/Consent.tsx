// Toestemmingsscherm: een AI-toepassing (bijv. Claude of Copilot) vraagt toegang namens deze gebruiker.
// Supabase Auth stuurt hierheen met ?authorization_id=...; na akkoord gaat de gebruiker terug naar de toepassing.
// De toepassing krijgt daarna alleen wat deze gebruiker zelf mag zien, en alleen lezen.
import { useEffect, useState } from "react";
import { supabase } from "../auth";

type Details = { authorization_id: string; redirect_uri: string; scope?: string; client: { name?: string; client_name?: string; uri?: string } };

export function Consent() {
  const id = new URLSearchParams(window.location.search).get("authorization_id");
  const [details, setDetails] = useState<Details | null>(null);
  const [error, setError] = useState<string | null>(id ? null : "Er ontbreekt een autorisatieverzoek in de link.");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!id || !supabase) return;
    supabase.auth.oauth.getAuthorizationDetails(id).then(({ data, error: e }) => {
      if (e || !data) return setError(e?.message ?? "Dit verzoek is ongeldig of verlopen.");
      if ("redirect_url" in data && !("authorization_id" in data)) { window.location.href = data.redirect_url; return; }
      setDetails(data as unknown as Details);
    });
  }, [id]);

  const decide = async (approve: boolean) => {
    if (!id || !supabase) return;
    setBusy(true);
    const { data, error: e } = approve ? await supabase.auth.oauth.approveAuthorization(id) : await supabase.auth.oauth.denyAuthorization(id);
    if (e || !data) { setBusy(false); return setError(e?.message ?? "Dat lukte niet."); }
    window.location.href = data.redirect_url;
  };

  const name = details?.client.name ?? details?.client.client_name ?? "Een AI-toepassing";
  let host = ""; try { host = details ? new URL(details.redirect_uri).host : ""; } catch { /* geen geldige URL */ }
  return (
    <main className="center">
      <div className="login card">
        <span className="wordmark">nordstyr</span>
        {error && <div className="notice notice-error">{error}</div>}
        {details && (<>
          <h1>{name} koppelen?</h1>
          <p className="muted">{name}{host && ` (${host})`} vraagt toegang tot NordStyr namens jou.</p>
          <ul className="muted">
            <li>Alleen lezen: goedgekeurde pagina's opzoeken en ophalen.</li>
            <li>Alleen wat jij zelf mag zien. Je rechten blijven gelden.</li>
            <li>Je kunt dit later intrekken door de koppeling in de toepassing te verwijderen.</li>
          </ul>
          <div className="row">
            <button className="btn btn-primary" disabled={busy} onClick={() => decide(true)}>Toestaan</button>
            <button className="btn btn-quiet" disabled={busy} onClick={() => decide(false)}>Weigeren</button>
          </div>
        </>)}
        {!details && !error && <p className="muted">Laden…</p>}
      </div>
    </main>
  );
}
