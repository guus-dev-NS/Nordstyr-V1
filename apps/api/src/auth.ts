import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

export type Identity = { tenantId: string; userId: string };

const supabaseUrl = process.env.SUPABASE_URL;
const jwks = supabaseUrl ? createRemoteJWKSet(new URL(`${supabaseUrl}/auth/v1/.well-known/jwks.json`)) : null;
// Alleen voor lokale tests: gedeeld HS256-geheim. In productie altijd JWKS van Supabase Auth.
const testSecret = process.env.JWT_TEST_SECRET ? new TextEncoder().encode(process.env.JWT_TEST_SECRET) : null;

/** Controleert het access token en leest tenant_id en app_user_id (gezet door app.custom_access_token_hook). */
export async function verifyToken(token: string): Promise<Identity | null> {
  let payload: JWTPayload;
  try {
    const opts = { audience: "authenticated", ...(supabaseUrl ? { issuer: `${supabaseUrl}/auth/v1` } : {}) };
    if (jwks) ({ payload } = await jwtVerify(token, jwks, opts));
    else if (testSecret) ({ payload } = await jwtVerify(token, testSecret, opts));
    else return null;
  } catch {
    return null;
  }
  const tenantId = payload.tenant_id, userId = payload.app_user_id;
  return typeof tenantId === "string" && typeof userId === "string" ? { tenantId, userId } : null;
}
