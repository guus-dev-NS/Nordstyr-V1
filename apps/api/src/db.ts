import postgres from "postgres";

// Verbindt als een loginrol die lid is van nordstyr_user (nooit een rol met BYPASSRLS). Op Supabase Edge: SUPABASE_DB_URL.
export const sql = postgres(process.env.DATABASE_URL ?? process.env.SUPABASE_DB_URL ?? "", {
  max: Number(process.env.DB_POOL_MAX ?? 5), prepare: false });

export type Tx = postgres.TransactionSql;

/** Draait fn in één transactie met de RLS-context van deze gebruiker. Zonder context ziet een query niets. */
export async function withContext<T>(tenantId: string, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`set local role nordstyr_user`;
    await tx`select app.set_context(${tenantId}, ${userId})`;
    return fn(tx);
  }) as Promise<T>;
}
