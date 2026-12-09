// Minimale hash-router: geen extra afhankelijkheid, werkt op elke statische host.
import { useEffect, useState } from "react";

export function useRoute(): string[] {
  const get = () => (window.location.hash.replace(/^#\/?/, "") || "library").split("/").filter(Boolean);
  const [parts, setParts] = useState(get);
  useEffect(() => {
    const on = () => setParts(get());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return parts;
}
export const go = (path: string) => { window.location.hash = "/" + path; };
