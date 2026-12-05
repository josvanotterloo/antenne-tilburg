import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

// Prisma stops auto-loading .env once a config file is present, so load it here
// (Node built-in — no new dependency). Uses .env, matching prior CLI behaviour.
// CI has no .env — env comes from GitHub Actions secrets — and loadEnvFile
// throws ENOENT on a missing file, so only load it when it exists.
if (existsSync(".env")) process.loadEnvFile();

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    // Not ts-node: it doesn't resolve this project's "@/*" path alias
    // (tsconfig.json has `paths` but no `baseUrl`, and ts-node's own
    // require-hook ordering with tsconfig-paths/register still failed to
    // resolve it in testing) — `prisma/seed.ts` only reaches this
    // transitively, via lib/resolve-artists.ts's `@/lib/reference-dedupe`
    // import, so a fresh `db:seed` run fails with MODULE_NOT_FOUND. tsx
    // (already a devDependency, already used by scripts/migrate-dev.ts
    // and scripts/check-migration-drift.ts) resolves it natively.
    seed: "tsx prisma/seed.ts",
  },
});
