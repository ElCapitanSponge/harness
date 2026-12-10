import path from "node:path";
import { defineConfig } from "vitest/config";

// The Electron smoke test needs a built app and a display, so it is not part of `pnpm test`. Run it with `pnpm test:desktop`.
export default defineConfig({
  test: {
    name: "desktop-smoke",
    root: path.resolve(import.meta.dirname, "../.."),
    include: ["src/smoke/**/*.smoke.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
