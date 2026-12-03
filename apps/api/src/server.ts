import { serve } from "@hono/node-server";
import { app } from "./app.js";
import { mcp } from "./mcp.js";

app.route("/", mcp);

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port });
console.log(`api op :${port}`);
