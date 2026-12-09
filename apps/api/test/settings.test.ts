// Tenantinstellingen: de klant kiest zelf het taalmodel voor import; alleen met tenant.settings.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, teardown, token } from "./fixture.js";

const { app } = await import("../src/app.js");
let ids: Record<string, string> = {};
const tk: Record<string, string> = {};
const call = (method: string, who: string, body?: unknown) => app.request("/v1/settings/ai-model", {
  method, headers: { authorization: `Bearer ${tk[who]}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

beforeAll(async () => {
  ids = await setup();
  for (const [who, t, u] of [["admin", ids.t, ids.admin], ["reader", ids.t, ids.reader]] as const) tk[who] = await token({ tenant_id: t, app_user_id: u });
  process.env.MISTRAL_API_KEY = "k";
});
afterAll(async () => { delete process.env.MISTRAL_API_KEY; await teardown(ids); });

describe("AI-model kiezen", () => {
  it("beheerder ziet aanbieders; zonder recht bestaat het niet", async () => {
    const r = await (await call("GET", "admin")).json();
    expect(r.active).toBe("Mistral mistral-medium-latest");
    expect(r.providers.find((p: { id: string }) => p.id === "mistral").available).toBe(true);
    expect(r.providers.find((p: { id: string }) => p.id === "azure_openai").available).toBe(false);
    expect((await call("GET", "reader")).status).toBe(404);
    expect((await call("PUT", "reader", { provider: "none" })).status).toBe(404);
  });
  it("kiezen, uitzetten en terug naar standaard; niet-beschikbare aanbieder geweigerd", async () => {
    expect(await (await call("PUT", "admin", { provider: "mistral", model: "mistral-small-latest" })).json())
      .toMatchObject({ current: { provider: "mistral", model: "mistral-small-latest" }, active: "Mistral mistral-small-latest" });
    expect(await (await call("PUT", "admin", { provider: "none" })).json()).toMatchObject({ active: null });
    expect((await call("PUT", "admin", { provider: "azure_openai", model: "x" })).status).toBe(400);
    expect(await (await call("PUT", "admin", { provider: null })).json()).toMatchObject({ current: null, active: "Mistral mistral-medium-latest" });
  });
});
