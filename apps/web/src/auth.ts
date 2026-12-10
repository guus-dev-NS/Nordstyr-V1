// Inloggen via Supabase Auth (Microsoft Entra). De webapp praat verder alleen met de NordStyr-API:
// het access token (met tenant_id en app_user_id uit de token-hook) gaat mee als Bearer.
import { createClient, type Session } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
export const supabase = url && key ? createClient(url, key) : null;

/** Inloggen en terugkomen op dezelfde pagina (nodig voor het toestemmingsscherm van AI-koppelingen). */
export const signInWithMicrosoft = () =>
  supabase?.auth.signInWithOAuth({ provider: "azure", options: { scopes: "email",
    redirectTo: window.location.pathname.startsWith("/oauth/") ? window.location.href : window.location.origin } });
export const signOut = () => supabase?.auth.signOut();

export function onSession(cb: (s: Session | null) => void): () => void {
  if (!supabase) { cb(null); return () => {}; }
  supabase.auth.getSession().then(({ data }) => cb(data.session));
  const { data } = supabase.auth.onAuthStateChange((_e, s) => cb(s));
  return () => data.subscription.unsubscribe();
}

/** Huidig access token; supabase-js ververst het zelf. */
export async function accessToken(): Promise<string | null> {
  return (await supabase?.auth.getSession())?.data.session?.access_token ?? null;
}

/** Team NordStyr: claim platform_admin uit de token-hook. Alleen voor de navigatie; de API controleert zelf. */
export async function isPlatformAdmin(): Promise<boolean> {
  const t = await accessToken();
  if (!t) return false;
  try { return JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).platform_admin === true; }
  catch { return false; }
}
