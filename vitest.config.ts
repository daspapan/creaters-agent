import { defineConfig } from "vitest/config";

/**
 * One Vitest config for the whole monorepo, split into two projects:
 *
 *  - unit:        fast tests with no network or database. Files named *.test.ts
 *  - integration: tests that need a real Postgres (DATABASE_URL). Files named *.int.test.ts
 *
 * Run one project with:  pnpm test:unit   or   pnpm test:integration
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          environment: "node",
          include: ["packages/*/src/**/*.test.ts", "apps/*/src/**/*.test.ts"],
          exclude: ["**/*.int.test.ts", "**/node_modules/**"],
        },
      },
      {
        test: {
          name: "integration",
          environment: "node",
          include: ["packages/*/src/**/*.int.test.ts", "apps/*/src/**/*.int.test.ts"],
          exclude: ["**/node_modules/**"],
          // Integration tests share one database, so run files one at a time.
          fileParallelism: false,
          testTimeout: 30_000,
        },
      },
    ],
  },
});
