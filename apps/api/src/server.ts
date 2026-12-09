import { serve } from "@hono/node-server";
import { api } from "./main.js";

// Node-host (lokaal en draagbaar naar elke container-host).
const port = Number(process.env.PORT ?? 8787);
serve({ fetch: api.fetch, port });
console.log(`api op :${port}`);
