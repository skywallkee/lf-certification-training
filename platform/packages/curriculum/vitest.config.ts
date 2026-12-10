import { defineConfig } from "vitest/config";

/** Coverage floors (pnpm test:coverage, run in CI): raise them as tests are added, never lower them to pass. */
export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: ["src/cli/**"],
      reporter: ["text-summary", "json-summary"],
      thresholds: { lines: 85, branches: 73, functions: 84, statements: 82 },
    },
  },
});
