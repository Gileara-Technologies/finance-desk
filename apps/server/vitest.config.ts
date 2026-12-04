import { defineConfig } from "vitest/config";

// The API tests drive a real Worker and a local D1; give them room on a busy machine: each
// file applies every migration (40 of them) to its own database before it starts.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 180_000 } });
