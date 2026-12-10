// Postgres-fouten naar HTTP. Onzichtbaar = 404 regelen de routes zelf; dit zijn invoerfouten.
// Nooit de ruwe databasemelding tonen: alleen eigen meldingen (hint 'user') gaan door, de rest wordt een vaste tekst.
const generic: Record<string, string> = {
  "23503": "Dit kan niet: er is nog iets aan gekoppeld, of een verwijzing bestaat niet.",
  "23514": "Deze wijziging is niet toegestaan.",
  "23502": "Er ontbreekt een verplicht veld.",
  "22023": "Ongeldige invoer.",
  "22P02": "Ongeldige invoer.",
};
export function pgStatus(e: unknown): { status: 400 | 409; body: { error: string; message?: string } } | null {
  const { code, hint, message } = e as { code?: string; hint?: string; message?: string };
  if (code === "23505") return { status: 409, body: { error: "conflict", message: "Dit bestaat al." } };
  if (code && code in generic) {
    return { status: 400, body: { error: "invalid", message: hint === "user" && message ? message : generic[code] } };
  }
  return null;
}
