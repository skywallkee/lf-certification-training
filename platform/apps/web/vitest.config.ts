import path from "node:path";
import { defineConfig } from "vitest/config";

/**
 * Unit tests (test/*.test.ts) and integration tests (test/integration/*.test.ts). The integration tests run the
 * server modules against a real Postgres database built by test/integration/global-setup.ts; they skip when
 * TEST_DATABASE_URL is not set.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "server-only": path.resolve(import.meta.dirname, "test/stubs/server-only.ts"),
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/integration/global-setup.ts"],
    setupFiles: ["test/integration/env.ts"],
    hookTimeout: 120_000,
    // Server logic only: pages and components are covered by the Playwright suite (e2e/), not counted here.
    // Floors for pnpm test:coverage (run in CI): raise them as tests are added, never lower them to pass.
    coverage: {
      provider: "v8",
      include: ["src/lib/**", "src/server/**"],
      reporter: ["text-summary", "json-summary"],
      thresholds: { lines: 55, branches: 48, functions: 46, statements: 54 },
    },
  },
});
