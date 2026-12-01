/**
 * Build of the CombatForge MCP server (src/mcp/server.ts) as one self-contained Node ESM bundle: dist-mcp/server.mjs.
 * Every dependency (MCP SDK, zod, immer, three, the studio code) is bundled, so `node dist-mcp/server.mjs` needs no
 * node_modules. Run with `npm run mcp:build`.
 */
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: false,
  logLevel: 'warn',
  define: { 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true' },
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: 'src/mcp/server.ts',
    outDir: 'dist-mcp',
    emptyOutDir: true,
    target: 'node20',
    minify: false,
    sourcemap: false,
    copyPublicDir: false,
    rollupOptions: {
      output: { format: 'es', entryFileNames: 'server.mjs', codeSplitting: false },
    },
  },
});
