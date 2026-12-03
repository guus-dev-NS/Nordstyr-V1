import postgres from "postgres";

// Verbindt als een loginrol die lid is van nordstyr_user (nooit een rol met BYPASSRLS).
export const sql = postgres(process.env.DATABASE_URL ?? "", { max: 10, prepare: false });

export type Tx = postgres.TransactionSql;

/** Draait fn in één transactie met de RLS-context van deze gebruiker. Zonder context ziet een query niets. */
export async function withContext<T>(tenantId: string, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`set local role nordstyr_user`;
    await tx`select app.set_context(${tenantId}, ${userId})`;
    return fn(tx);
  }) as Promise<T>;
}
