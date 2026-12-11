// Testdata: standaardmethodiek (GET /v1/methodology) voor de mocks van de web-tests.
export const METHODOLOGY = { module: "gov_library", levels: [
  { position: 1, name: "Organisatiebreed", children: [], has_flow: false, org_wide: true },
  { position: 2, name: "Afdeling", children: [3], has_flow: false, org_wide: false },
  { position: 3, name: "Proces", children: [4], has_flow: false, org_wide: false },
  { position: 4, name: "Taak", children: [5], has_flow: true, org_wide: false },
  { position: 5, name: "Stap", children: [], has_flow: true, org_wide: false }] };
export const isMethodology = (url: string) => url.endsWith("/v1/methodology");
export const methodologyResponse = () => new Response(JSON.stringify(METHODOLOGY), { status: 200, headers: { "content-type": "application/json" } });
