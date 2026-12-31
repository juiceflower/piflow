import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@piflow/core/types": path.resolve(__dirname, "packages/core/src/types.ts"),
      "@piflow/core": path.resolve(__dirname, "packages/core/src/index.ts"),
      "@piflow/runtime": path.resolve(__dirname, "packages/runtime/src/index.ts"),
      "@piflow/server": path.resolve(__dirname, "packages/server/src/index.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["packages/*/test/**/*.test.ts"],
    testTimeout: 15000,
  },
});
