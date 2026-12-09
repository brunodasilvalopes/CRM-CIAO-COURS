import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname) },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["lib/**/*.ts", "clickhouse/**/*.ts", "scripts/**/*.ts"],
      // Règles métier : 90 % de lignes au moins (critère de la phase 3 du CLAUDE.md).
      thresholds: { "lib/rules/**": { lines: 90 } },
    },
  },
});
