import { defineConfig } from "vitest/config";

// The API tests drive a real Worker and a local D1; give them room on a busy machine.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 60_000 } });
