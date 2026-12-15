import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";

// The new Centra app. In Phase 0 it lives at /next/ beside the old pages (docs/UPGRADE-PLAN.md).
// `pnpm dev` serves it on :5173 and sends /api and /auth to the local Worker on :8787.
const worker = "http://localhost:8787";

export default defineConfig({
  base: "/next/",
  plugins: [tanstackRouter({ target: "react", autoCodeSplitting: true }), react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: { "/api": worker, "/auth": worker, "/brand": worker, "/health": worker },
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: { outDir: "dist", emptyOutDir: true, sourcemap: false },
});
