import { defineConfig, devices } from "@playwright/test";

// Smoke layer only (see docs/features/e2e-smoke-test.md) — one journey
// (Add Product), Chromium only, no retries (a flaky run should be visible,
// not silently retried away). Run against a production build
// (`npm run build && npm run start`) with a seeded admin and a real
// Postgres database — see that doc for local-run setup.
export default defineConfig({
  testDir: "./e2e",
  // Not fullyParallel: every spec here shares one dev server and one
  // Postgres database/container, with no isolation strategy for that yet
  // — a second spec (unique-per-run fixtures or not) shouldn't silently
  // start racing this one just by existing. Revisit once there's an
  // actual multi-spec isolation story.
  retries: 0,
  reporter: "list",
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
    trace: "off",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
