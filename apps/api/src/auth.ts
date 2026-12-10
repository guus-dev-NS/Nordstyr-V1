import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

/** clientId = OAuth-client (AI-toepassing) uit het token; ontbreekt bij een gewone sessie. */
export type Identity = { tenantId: string; userId: string; clientId?: string };
/** Token van team NordStyr. Platformrechten worden daarnaast altijd in de database gecontroleerd. */
export type PlatformIdentity = { authUserId: string };

const supabaseUrl = process.env.SUPABASE_URL;
const jwks = supabaseUrl ? createRemoteJWKSet(new URL(`${supabaseUrl}/auth/v1/.well-known/jwks.json`)) : null;
// Alleen voor lokale tests: gedeeld HS256-geheim. In productie altijd JWKS van Supabase Auth.
const testSecret = process.env.JWT_TEST_SECRET ? new TextEncoder().encode(process.env.JWT_TEST_SECRET) : null;

/** Controleert het access token en leest tenant_id en app_user_id (gezet door app.custom_access_token_hook). */
async function verify(token: string): Promise<JWTPayload | null> {
  let payload: JWTPayload;
  try {
    // Gewone sessietokens hebben aud "authenticated"; OAuth-tokens van een AI-toepassing mogen ook de MCP-resource als aud hebben.
    const audience = ["authenticated", ...(process.env.MCP_PUBLIC_URL ? [`${process.env.MCP_PUBLIC_URL}/mcp`] : [])];
    const opts = { audience, ...(supabaseUrl ? { issuer: `${supabaseUrl}/auth/v1` } : {}) };
    if (jwks) ({ payload } = await jwtVerify(token, jwks, opts));
    else if (testSecret) ({ payload } = await jwtVerify(token, testSecret, opts));
    else return null;
  } catch (e) {
    // Alleen de reden loggen (nooit het token), zodat afgewezen AI-koppelingen te herleiden zijn.
    console.warn("token geweigerd:", (e as { code?: string }).code ?? (e as Error).message);
    return null;
  }
  return payload;
}

export async function verifyToken(token: string): Promise<Identity | null> {
  const payload = await verify(token);
  if (!payload) return null;
  const tenantId = payload.tenant_id, userId = payload.app_user_id;
  if (typeof tenantId !== "string" || typeof userId !== "string") return null;
  const clientId = typeof payload.client_id === "string" && /^[0-9a-f-]{36}$/i.test(payload.client_id) ? payload.client_id : undefined;
  return clientId ? { tenantId, userId, clientId } : { tenantId, userId };
}

export async function verifyPlatformToken(token: string): Promise<PlatformIdentity | null> {
  const payload = await verify(token);
  return payload?.platform_admin === true && typeof payload.sub === "string" ? { authUserId: payload.sub } : null;
}
