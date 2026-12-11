// Bronadapters: een onderwerp in richtlijnen & bronnen (of een bibliotheekpagina) verwijst naar kennis in een ander systeem (PIM, DAM, brandbank, HR, legal) zonder
// de inhoud op te slaan. Elke adapter hoort bij een connectormodule in app.modules die team NordStyr per
// tenant aan- of uitzet. Nu alleen 'link' (verwijzing); systeemkoppelingen met live ophalen volgen in fase 2.
export interface SourceAdapter {
  /** Waarde in gov_library.node_sources.adapter. */
  code: string;
  /** Connectormodule die aan moet staan. */
  module: string;
  /** Controleert en normaliseert de verwijzing; null = ongeldig. */
  normalize(ref: string): string | null;
  /** Fase 2: haalt actuele data uit het bronsysteem (PIM, DAM, HR) voor levering aan AI, met de tenantconfig
   *  van de connectormodule. Ontbreekt = alleen verwijzing. Richtlijnen & bronnen (ref_data.sources) gebruikt dit. */
  fetch?(ref: string, config: Record<string, unknown>): Promise<{ text: string; fetched_at: string } | null>;
}

const link: SourceAdapter = {
  code: "link",
  module: "src_link",
  normalize(ref) {
    try {
      const u = new URL(ref.trim());
      return u.protocol === "https:" ? u.toString() : null;
    } catch { return null; }
  },
};

export const SOURCE_ADAPTERS: Record<string, SourceAdapter> = { link };
