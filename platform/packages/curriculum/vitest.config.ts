import { defineConfig } from "vitest/config";

/** Coverage floors (pnpm test:coverage, run in CI): raise them as tests are added, never lower them to pass. */
export default defineConfig({
  test: {
    // Several tests load every file under content/ (hundreds of lessons, questions and tasks); with coverage on a
    // CI runner that takes about 5 s, the default timeout.
    testTimeout: 30_000,
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: ["src/cli/**"],
      reporter: ["text-summary", "json-summary"],
      thresholds: { lines: 85, branches: 73, functions: 84, statements: 82 },
    },
  },
});
