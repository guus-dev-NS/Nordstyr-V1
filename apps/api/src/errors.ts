// Postgres-fouten naar HTTP. Onzichtbaar = 404 regelen de routes zelf; dit zijn invoerfouten.
export function pgStatus(e: unknown): { status: 400 | 409; body: { error: string; message?: string } } | null {
  const code = (e as { code?: string }).code;
  if (code === "23505") return { status: 409, body: { error: "conflict" } };
  if (code && ["22023", "22P02", "23503", "23514", "23502"].includes(code)) {
    return { status: 400, body: { error: "invalid", message: (e as Error).message } };
  }
  return null;
}
