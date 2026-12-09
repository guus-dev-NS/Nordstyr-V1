import type { ReactNode } from "react";

export const Card = ({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) => (
  <section className="card stack">
    {(title || actions) && <div className="head">{title && <h2>{title}</h2>}{actions}</div>}
    {children}
  </section>
);

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="field"><span>{label}</span>{children}</label>
);

export const ErrorNote = ({ error }: { error: Error | null }) =>
  error ? <div className="notice notice-error" role="alert">{error.message === "not_found" ? "Niet gevonden of geen toegang." : error.message}</div> : null;

const statusLabel = { draft: "Concept", proposed: "Voorstel", published: "Goedgekeurd", superseded: "Vervangen", rejected: "Afgewezen" } as const;
export const StatusTag = ({ status }: { status: keyof typeof statusLabel }) => (
  <span className={`tag ${status === "published" ? "tag-ok" : status === "proposed" ? "tag-revise" : "tag-line"}`}>{statusLabel[status]}</span>
);
