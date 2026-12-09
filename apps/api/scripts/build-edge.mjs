// Bundelt de API voor Supabase Edge (Deno): alle npm-deps erin, Node-builtins als "node:x" (Deno eist het prefix).
import { build } from "esbuild";
import { builtinModules } from "node:module";

const builtins = new Set(builtinModules);
await build({
  entryPoints: ["src/edge.ts"],
  outfile: "../../supabase/functions/api/bundle.js",
  bundle: true, platform: "node", format: "esm", target: "es2022", logLevel: "warning",
  banner: { js: [
    "import { createRequire as __cr } from 'node:module';",
    "import __process from 'node:process';",
    "import { Buffer as __Buffer } from 'node:buffer';",
    "import { setImmediate as __si, clearImmediate as __ci } from 'node:timers';",
    "const require = __cr(import.meta.url);",
    // Supabase Edge Runtime heeft deze Node-globals niet (postgres.js gebruikt ze).
    "globalThis.process ??= __process; globalThis.Buffer ??= __Buffer; globalThis.global ??= globalThis;",
    "globalThis.setImmediate ??= __si; globalThis.clearImmediate ??= __ci;",
  ].join(" ") },
  plugins: [{ name: "node-prefix", setup(b) {
    b.onResolve({ filter: /^[a-z_]+(\/[a-z_]+)?$/ }, (a) =>
      builtins.has(a.path) ? { path: `node:${a.path}`, external: true } : undefined);
  } }],
});
