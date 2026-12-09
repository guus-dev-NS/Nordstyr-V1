import { Hono } from "hono";
import { api } from "./main.js";

// Supabase Edge Functions-host (tussenoplossing, besluit Guus 9 dec 2026). Verzoeken komen binnen als /api/...
// Wordt gebundeld naar supabase/functions/api/bundle.js (zie package.json build:edge); niet in git.
declare const Deno: { serve(handler: (req: Request) => Response | Promise<Response>): unknown };
const edge = new Hono().route("/api", api);
Deno.serve(edge.fetch);
