import { app } from "./app.js";
import { mcp } from "./mcp.js";
import { platform } from "./platform.js";

// Volledige API (app + MCP + platform). Eén samenstelling voor elke host: Node (server.ts) en Supabase Edge (edge.ts).
app.route("/", mcp);
app.route("/", platform);
export const api = app;
