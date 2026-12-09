import { defineConfig } from "vitest/config";

/** Coverage floors (pnpm test:coverage, run in CI): raise them as tests are added, never lower them to pass. */
export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: ["src/index.ts", "src/selftest.ts"],
      reporter: ["text-summary", "json-summary"],
      thresholds: { lines: 54, branches: 51, functions: 50, statements: 52 },
    },
  },
});
