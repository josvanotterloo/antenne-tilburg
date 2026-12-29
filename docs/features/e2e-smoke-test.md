# Playwright smoke test for Add Product in CI

**Status:** branch `feature/e2e-add-product-smoke` — built, awaiting
`/code-review` (2026-12-05).

The project's only prior acceptance layer
(`docs/features/acceptance-tests.md`) is deliberately browser-free — step
definitions call route handlers / `lib/catalog.ts` directly. That's correct
for what it does, but three separate `tasks/lessons.md` entries
(`2026-07-31b`, `2026-08-21c`, `2026-07-15`) record a fully green
Vitest/jsdom/`tsc` suite missing a real-browser-only bug (a nested `<form>`
silently refusing to submit; a `"use client"` module export breaking at the
Next.js bundler boundary), caught only by manual click-through. This adds
the first automated real-browser layer — one journey, Add Product, the one
that keeps recurring across this project's close-outs.

## Scope (first version)

One Playwright spec (`e2e/admin-add-product.spec.ts`), Chromium only:
1. Log in as the seeded shop admin.
2. Save a product with a supplier.
3. Supplier field still shows that supplier immediately after save, no
   reload (the remembered-supplier feature's headline behavior — see
   `docs/features/remember-supplier.md`).
4. Reload the page — still shows it.

**Explicitly not in scope:** the dangling-supplier notice (already covered
by `ProductForm.test.tsx`'s component test, at a faster, non-flaky layer);
any other journey; any browser besides Chromium; running on anything but
`push` to `master`; automated local scratch-DB provisioning (manual steps
below, this round); HTML report / trace-viewer wiring.

## What changed

- **`@playwright/test`** added as a devDependency.
- **`playwright.config.ts`** — `testDir: "./e2e"`, Chromium only, `retries: 0`
  everywhere (including CI): a flaky run should be visible, not silently
  retried away.
- **`vitest.config.ts`** — excludes `**/e2e/**`, so Vitest's default
  `*.spec.ts` include glob never collects Playwright's own spec files and
  tries to run them under jsdom with the wrong `test`/`expect`.
- **`data-testid="product-form-submit"`** on `ProductForm.tsx`'s submit
  button, and **`data-testid="admin-login-submit"`** on the login page's —
  stable, non-i18n selectors for the two submit actions the spec drives.
- **`e2e/admin-add-product.spec.ts`**:
  - Creates its own `Supplier` fixture directly via a plain `PrismaClient`
    (reading `DATABASE_URL` from the environment, same as the app), with a
    unique name per run. This is the *only* fixture created outside the
    browser: `Combobox`'s `allowCreate={false}` on the Supplier field (the
    only field set that way) means inline create isn't enabled for it — no
    reason for that choice is documented anywhere (checked git history and
    every doc that touches it). Suppliers are created today at Catalog ->
    Suppliers; enabling inline create would currently let near-duplicates
    through (e.g. "Clone" vs "clone"), since Supplier lacks the
    `normalizedName` dedupe check the other reference entities
    (Artist/Label/Genre/Product Type) have — see `tasks/todo.md`'s
    Platform/tech-debt section.
  - Creates its Artist/Label/Genre fixtures for real, through each field's
    own quick-add row (unique name per run) — exercises the real
    `POST /api/admin/{artists,labels,genres}` endpoints rather than
    depending on `prisma/seed.ts`'s fixed sample data, so the spec stays
    immune to seed-data drift. Product Type is left alone: the page itself
    already server-prefills it from the seeded `12"` format
    (`app/admin/catalog/new/page.tsx`'s `DEFAULT_PRODUCT_TYPE_NAME`), so
    there's nothing to pick — found while writing the spec, not assumed.
  - Waits on the real debounced `GET /api/admin/suppliers` response
    (`page.waitForResponse`) before clicking the matching option, never on
    keystroke timing — the suppliers search shares the same debounce
    mechanism as the flaky `Combobox.test.tsx` test fixed on this same
    branch (see below), and this sidesteps that whole class of flakiness
    by not depending on timing at all.
- **`.github/workflows/ci.yml`** — new `e2e-smoke` job, isolated from `ci`
  and `npm-audit` (same reasoning already documented for why those two are
  separate: a slow/flaky real-browser job must never block either). Only
  on `push` to `master`:
  - The same `postgres:16` service container and the same four existing
    secrets as the `ci` job — no new secrets (see
    `docs/instructions/ci.md`): two ephemeral admin passwords
    (`openssl rand -hex 16`) are generated per run into `$GITHUB_ENV`
    instead.
  - `RESEND_API_KEY=""`, `SENTRY_DSN=""`, no `SENTRY_AUTH_TOKEN` at all.
    Verified safe: `lib/email/send.ts`'s `sendEmail()` reads those env vars
    *inside* the function body, never at import time, and this spec's
    journey never calls it; `docs/instructions/ci.md` already documents
    the equivalent fact for `SENTRY_DSN`. `SENTRY_AUTH_TOKEN` must be
    absent, not just empty — its presence is what triggers the Sentry
    webpack plugin's source-map upload at build time.
  - Playwright's browser binary is cached (`actions/cache`, keyed on
    `package-lock.json`'s hash, so a Playwright version bump invalidates
    it automatically).
  - The server-readiness wait is a bounded loop (30 one-second tries) that
    fails the job loudly with a clear message if the server never comes
    up — never an unbounded or silently-swallowed wait.

## Fixed along the way: `npm run db:seed` failed on a fresh database

Found while standing up a local scratch Postgres DB to verify this spec
end-to-end — the first time anything in this repo actually ran `db:seed`
outside of whatever state developers' own machines already had.
`prisma.config.ts`'s `seed` command ran `ts-node`, which doesn't resolve
this project's `@/*` path alias (`tsconfig.json` has `paths` but no
`baseUrl`); `prisma/seed.ts` only reaches the alias transitively, via
`lib/resolve-artists.ts`'s `@/lib/reference-dedupe` import, so this had no
reason to surface until that import existed. Fixed by switching the seed
command to `tsx` (already a devDependency, already used by
`scripts/migrate-dev.ts`), which resolves the alias natively. Logged in
`tasks/lessons.md` (2026-12-05).

## Running it locally

No automated scratch-DB provisioning in this first version — by hand:

```
createdb antenne_tilburg_e2e_scratch
export DATABASE_URL="postgresql://<you>@localhost:5432/antenne_tilburg_e2e_scratch"
psql "$DATABASE_URL" -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm;'
npx prisma migrate deploy

export SEED_ADMIN_SHOP_PASSWORD=$(openssl rand -hex 16)
export SEED_ADMIN_DEV_PASSWORD=$(openssl rand -hex 16)
npm run db:seed

export NEXTAUTH_SECRET=$(openssl rand -base64 32)
export NEXTAUTH_URL="http://localhost:3100"
export AUTH_COOKIE_PREFIX="e2e-"
export EMAIL_ENCRYPTION_KEY=$(openssl rand -hex 32)
export RESEND_API_KEY=""
export SENTRY_DSN=""
export PLAYWRIGHT_BASE_URL="http://localhost:3100"
npm run build
PORT=3100 npm run start &

npm run test:e2e
```

No teardown needed in CI (fresh container every run); locally, re-running
against the same scratch DB just creates another throwaway Artist/Label/
Genre/Supplier/Product each time.

**Always set `AUTH_COOKIE_PREFIX="e2e-"` for this (and for any manual
real-browser check against a throwaway server on another port, same
host).** Cookies are scoped by host, not port — `localhost:3000` (a real
dev session) and `localhost:3100`/`3101` (this server, or a manual
browser-check server) share the same cookie jar. Each such run also
generates a fresh, random `NEXTAUTH_SECRET`, so without a distinct cookie
name a login here silently logs out whoever is signed in at
`localhost:3000`: NextAuth writes the same `authjs.session-token` cookie,
signed with this run's own secret, and the dev server then can't decrypt
it (`getToken` just returns null, same as no session at all). Setting
`AUTH_COOKIE_PREFIX` renames every NextAuth cookie this server writes
(`lib/auth.config.ts`'s `sessionCookieName`/`cookieOverrides`), so it can
never collide with the dev server's unprefixed ones. Never set this
for the real dev server itself.

## Explicitly not covered

See "Scope" above. The pre-existing flaky `Combobox.test.tsx` debounce
test and the `feature/combobox-focus` rework (parked, see
`tasks/todo.md`) are separate pieces of work, not part of this branch's
own scope beyond the debounce test's own fix below.

## Flaky test fix, same branch (first commit)

Per explicit instruction, `components/ui/Combobox.test.tsx`'s flaky
debounce test (`tasks/todo.md`, found 2026-12-02: 1-in-26 observed
failure rate under real timers) was fixed as this branch's first commit,
before any Playwright work: `vi.useFakeTimers({ shouldAdvanceTime: true })`
+ `userEvent.setup({ advanceTimers: vi.advanceTimersByTime })`, assertions
unchanged. Verified: 20/20 isolated reruns and 5/5 full-suite reruns
clean. Does not touch or conflict with `feature/combobox-focus` — that
branch's own four `/code-review` rounds explicitly left this test alone
(it already opens via click-then-type, unaffected by that branch's
focus/blur changes), and a trial merge of `feature/combobox-focus` into
this branch (then aborted) confirmed `Combobox.test.tsx` merges clean; the
only actual conflict found was in `ProductForm.test.tsx`, pre-existing
from before this branch even started (inherited from
`feature/combobox-focus` and `feature/remember-supplier` diverging after
the branch split), not something this branch's work introduced.

## Fixed during `/code-review`

Real findings, all fixed:
- **`vi.useRealTimers()` ran as a trailing statement, not in `try`/`finally`.**
  If any assertion in the de-flaked debounce test threw, cleanup never ran
  and fake timers leaked into every later test in the file (`afterEach`
  only calls `vi.restoreAllMocks()`, which doesn't touch timers) — turning
  one failure into a cascade. Wrapped the test body in `try`/`finally`.
- **The Supplier `waitForResponse` could resolve against the wrong
  request.** `Combobox` also fires its own unfiltered, empty-query search
  on focus (same component, same endpoint) — the original predicate only
  checked the URL and method, so that request could satisfy it before the
  real debounced search for the typed name even completed, exactly the
  kind of flakiness this wait was meant to avoid. Fixed by matching the
  response's own `q` search param against the exact name typed.
- **Artist/Label/Genre quick-adds weren't awaited for their `POST` to
  resolve.** `Combobox`'s quick-add is async (`POST`, then `onChange` once
  it resolves) — moving on to the next field or Save before that settled
  risked submitting with a field still empty under load, a flaky failure
  only surfacing downstream as a confusing missing-field error. Added a
  `quickAdd` helper that waits on the real `POST` response.
- **The CI job's server-stop could miss the real process.** `npm run
  start & echo $! > server.pid` captures the `npm` wrapper's PID, not
  reliably the `next start` child actually bound to the port on Linux.
  Harmless on GitHub's ephemeral runners (torn down after the job either
  way) but wrong in general — switched to killing by port
  (`lsof -ti :3000 | xargs -r kill`), the same pattern already established
  in `tasks/lessons.md` (2026-08-17) for exactly this class of problem.
- **`fullyParallel: true` had no isolation story for a future second
  spec.** Harmless with exactly one spec today, but every spec here shares
  one dev server and one DB with no documented isolation strategy — a
  later spec added without realizing this could start racing this one by
  default. Removed (defaults to `false`) until there's an actual
  multi-spec isolation plan.
- **`ts-node` was dead weight.** Switching `prisma.config.ts`'s seed
  command to `tsx` (above) left it with zero remaining references —
  confirmed by grep, removed from `package.json`.

**Declined**, logged as tech debt in `tasks/todo.md` instead:
- Unifying the `ci`/`e2e-smoke` jobs' duplicated Postgres-service/
  migration steps into a shared GitHub Actions definition — real
  duplication, but a deliberate change, not a mid-review one.
- Making `--with-deps` conditional on the Playwright browser-cache hit, to
  skip its `apt-get` cost on a warm cache — Playwright's own docs
  recommend keeping it unconditional for reliability, and apt-get over
  already-present packages is typically fast; not worth the added
  fragility for a marginal saving.

## Tests

- `components/ui/Combobox.test.tsx` — debounce test de-flaked (see above).
- `e2e/admin-add-product.spec.ts` — the one smoke scenario (see Scope).
- No change to the Vitest suite's count: the smoke test runs outside it
  entirely, excluded via `vitest.config.ts`.
- Measured CI time and flakiness observation: *pending the first `master`
  run after merge — to be filled in before close-out.*
