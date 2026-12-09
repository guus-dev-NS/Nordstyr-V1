import { serve } from "@hono/node-server";
import { app } from "./app.js";
import { mcp } from "./mcp.js";
import { platform } from "./platform.js";

app.route("/", mcp);
app.route("/", platform);

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port });
console.log(`api op :${port}`);
