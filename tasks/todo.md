# Todo

Current work queue. Keep Active short — move items to Backlog if not in-flight.
Go-live is tracked separately: see `docs/go-live-checklist.md`, not this file.

## Active

### Admin CRUD slices (each: TDD, own branch, full close-out)
IA: Content = {posts, newsletter}; Settings = {hours, notices, subscribers, users}.
- [x] Blog posts — `docs/features/admin-blog-posts.md`
- [x] ~~Events~~ — **removed entirely** (2026-07-08); notices cover one-off
      announcements. `docs/features/remove-events.md`
- [x] Notices — `docs/features/admin-notices.md`
- [x] Opening hours — base weekly grid; `docs/features/admin-opening-hours.md`
      (holiday/adjusted overrides deferred)
- [x] Newsletter subscribers — `docs/features/admin-subscribers.md`
- [x] Users — `docs/features/admin-users.md`
- ~~Want-list requests~~ — **dropped** (removed from plan)

**Admin CRUD sequence complete** (blog posts, notices, opening hours,
subscribers, users). Remaining admin sections: none — all managed entities have
real admin UIs.

### Stock management
- [x] Suppliers, supply orders (create/edit/receive, re-receiving a PARTIAL
      order), and a `StockTransaction` ledger replacing the old hand-edited
      `Product.quantity` — `docs/features/stock-management.md` (supersedes
      `docs/features/stock-quantity.md`)
- [x] Dymo label printing (2026-08-06) — `GET /api/admin/label/[productId]`
      generates DYMO Connect XML for a 89×36mm label (part 99012); Print
      label button on the edit page and a print icon on the catalog list,
      both gated on a required-fields guard. `DYMO_MODE=preview` (default)
      serves the XML for manual verification; `print` POSTs it to the local
      Dymo Connect service. Physical-printer verification (paper `<Id>`,
      row 3/4 text fitting, print-success response shape) still pending —
      `docs/features/dymo-label-printing.md`
- [x] Reference page typeahead (2026-08-06) — `/admin/catalog/reference`
      (labels/genres/product-types/artists) upgraded from an unbounded flat
      list to server-side search, reusing the existing `?q=` typeahead
      endpoints. Fixes the actual scale bug (the page's own SSR fetch
      loaded every row, no limit) at production scale (55k+ artists,
      10k+ labels). Deferred: `Combobox`'s `_count` join now runs on every
      typeahead caller including the product-form combobox (bounded cost,
      not a shared hook with `ReferenceSection`'s debounce by deliberate
      design) — `docs/features/reference-page-typeahead.md`
- [x] Order & transaction system redesign (2026-08-07) — product-driven
      quick-add ordering (one-click "Order" button on catalog/transactions
      rows), a grouped orders overview (`/admin/catalog/orders`, by
      supplier/date/flat) with inline quantity edit and per-line receive,
      mark-all-as-sent, and a new monthly transactions ledger
      (`/admin/catalog/transactions`); replaces the old manual order
      create/edit/detail pages entirely. `Product.supplierId` /
      `Label.supplierId` added to link products to suppliers —
      `docs/features/order-transaction-redesign.md`
- [x] Various Artists / compilation support (2026-08-20) —
      `Product.isVariousArtists` + `Product.contents`, a shared "Various
      Artists" `Artist` entity (find-or-create, rename-guarded), admin
      `ProductForm` checkbox + contents textarea, and search matching on
      `contents` — `docs/features/various-artists-compilations.md`
- [x] Initial stock on product create + "+1" button + drop forced
      adjustment reason (2026-10-15, `docs/qa/spec-admin-stock-artist.md`
      A1–A3) — creating a product now writes an initial `IN` stock
      transaction through `applyStockTransaction` (defaults to quantity 1,
      0 stays hidden), a "+1" button mirrors the existing "Sell one" on
      both the catalog list and the edit page, and stock adjustments no
      longer require a reason/note. Reviewed by both `/code-review` and
      `@code-reviewer`; two should-fix findings (an unbounded quantity
      input that could overflow Postgres's `Int`, and a stock-write
      failure on create surfacing as an unhandled 500) and a UI nit
      (Sell one/+1 sharing one busy-state tracker) fixed before merge.

### Product ↔ Genre many-to-many (2026-08-21)
- [x] `Product.genreId` (single FK) replaced with `ProductGenre`, an
      explicit join table mirroring `ProductArtist` — a release can belong
      to more than one genre. Every consumer updated (admin multi-select
      form, admin/public lists, search, newsletter arrivals grouping,
      DYMO label, public JSON API). Legacy migration script now imports
      every comma-separated `genre_id`, not just the first, and maps
      `hints` → `contents` for VA products. Also fixed, found during this
      task's own manual verification: all four admin reference-list pages
      were crashing at runtime from an unrelated pre-existing bug (a
      constant/function exported from a `"use client"` module and imported
      by a Server Component) — `docs/features/product-genre-many-to-many.md`

### Legacy data migration (2026-08-21)
- [x] Migration script written and dry-run verified against the real dump
      (`/Users/josvanotterloo/Downloads/_Antenne_Database_.sql`) —
      `scripts/migrate-legacy-data.ts` + `lib/mysql-dump-parser.ts`.
      **Not yet run for real** — `docs/features/legacy-migration.md`.
- [ ] **Run the real migration** (`npx tsx scripts/migrate-legacy-data.ts <dump>`,
      no `--dry-run`) when ready to cut over.
- [ ] **After migration, verify:** product count, artist count, and label
      count match the old system (not just internal script consistency —
      compare against the legacy admin/DB directly). See
      `docs/features/legacy-migration.md`'s Verification section for the
      full checklist (re-run dry-run for idempotency, spot-check known
      releases, opening-balance backfill for any orphaned stock history,
      cover-image files still need a separate copy).
- [x] Forced-capitals conversion (`scripts/uppercase-names.ts --apply`)
      applied for real to the dev database `antenne_tilburg`, 2026-12-07
      — restore point taken first at `~/antenne_tilburg_before_caps.sql`.
      5 case-collision pairs (`Mr. Fingers`/`MR. FINGERS`, `Jeff Mills`/
      `JEFF MILLS`, `Surgeon`/`SURGEON`, `BIOSPHERE`/`Biosphere`,
      `VRIL`/`Vril`) were intentionally left unresolved — the script
      never auto-merges a collision. A fresh legacy import will merge
      each pair automatically (`importReferenceTable` in
      `scripts/migrate-legacy-data.ts` dedupes by the post-
      `forceCapitals` normalized name *before* any insert), so **no
      manual fix is needed before the real migration above runs**. The
      QA test fixture products (`QA Cover Removal Check`, `QA Remember
      Supplier`) were sold to zero quantity afterward. See
      `docs/sessions/2026-12-07.md`.

## Backlog

### Admin CRUD
Complete — see the Active section above (managed lists, products, blog posts,
notices, opening hours, subscribers, users all have real admin UIs). Remaining nuance:
adjusted/holiday opening-hours overrides are deferred (noted in Active).

### Public pages pulling real data
- [x] Design foundation — `DESIGN.md`/`PRODUCT.md`, tokens, fonts, chrome restyle
      ("The Pirate Signal") — `docs/features/public-blog.md`
- [x] Stock listing — filterable by the managed lists + "Just In" (createdAt < 30d)
      — `docs/features/public-catalog-search.md`
- [x] New Arrivals overhaul (2026-08-05) — renamed "Stock" → "New Arrivals" in
      nav/copy; `/stock` simplified to the last 100 in-stock arrivals, no
      filters/search/sort/pagination/grid; removed price and clickable
      artist/label links from every public surface (incl. JSON-LD, RSS,
      `/api/catalog`); deleted the This Week/Last Week/Back In Stock sections
      — `docs/features/new-arrivals-overhaul.md`
- [x] Home "Just In" (100 latest) + blog teaser + visit teaser — `docs/features/public-home.md`
- [x] Blog index + `[slug]` post pages — `docs/features/public-blog.md`
- [x] ~~Events~~ — dropped from public (2026-07-04, `docs/features/public-surface-trim.md`),
      then removed entirely (2026-07-08, `docs/features/remove-events.md`).
- [x] Visit/Contact — live opening hours + map — `docs/features/public-visit.md`
- [x] About + FAQ real content — `docs/features/public-about.md`, `docs/features/public-faq.md`
- [x] Newsletter signup form (name + email) → NewsletterSubscriber — `docs/features/public-newsletter.md`
- [x] Newsletter sending — double opt-in, admin composer, Resend send to confirmed
      subscribers, one-click unsubscribe — `docs/features/newsletter-sending.md`
- [x] ~~Want-list / request form~~ — dropped: removed the orphaned admin want-list page;
      no public form. `WantListRequest` model kept in the schema (harmless).
      `docs/features/remove-want-list.md`
- [x] `SocialLinks` lives in the site footer (every page). Added to the home page then
      removed as redundant with the footer — `docs/features/footer-redesign.md`

### Orders
- [ ] Export PDF per supplier group on the orders overview page
      (`/admin/catalog/orders`) — button already present, currently disabled.
- [ ] **Legacy multi-open-order-per-supplier data check.** `lib/order-overview.ts`'s
      supplier grouping assumes at most one non-RECEIVED `SupplyOrder` per supplier
      (an invariant quick-add enforces going forward, but the old manual order-creation
      form — removed in this redesign — had no such constraint). If a supplier ever
      ends up with two open orders in real data, the grouped overview would silently
      show lines from both under one header, keyed off only one order's id/status —
      "Mark all as sent" would then only affect one of the two. Not relevant until/unless
      a legacy-data migration or audit surfaces this; run
      `SELECT "supplierId", count(*) FROM "SupplyOrder" WHERE status <> 'RECEIVED' GROUP BY 1 HAVING count(*) > 1;`
      against production before relying on the grouped view for a supplier with prior
      manually-created orders, and consolidate or re-key the grouping by order id if any
      are found.

### Platform / tech debt
- [ ] **`Combobox.tsx`'s open dropdown visually covers its own error line.**
      Found 2026-12-29 (manual browser check, supplier quick-add) —
      `tasks/lessons.md`'s 2026-12-29 entry has the full detail. A failed
      quick-add (409) leaves the dropdown open; its `<ul className="absolute
      z-10 ...">` and the `{error && <p role="alert">}` below it both start
      at the same offset, so the open dropdown paints over the error text.
      The text is correct and present for a screen reader/test, just not
      visible to a sighted admin until they close the dropdown (Escape or
      click-away). Affects every `allowCreate` field (Label/Artist/Genre/
      Product Type/Supplier), not just the new Supplier one. Worth folding
      into the parked `feature/combobox-focus` rework (same component,
      already carrying deliberate tech debt) rather than a standalone fix.
- [ ] **`feature/combobox-focus`: 4 review rounds, parked; needs a shared
      state hook before merge.** Change 5 (the Playwright smoke test) is
      now merged (2026-12-05), so that precondition is met — the
      remaining blocker is the shared state hook refactor. **Merge-conflict
      surface grew again on `feature/force-capitals` (2026-12-05):**
      `MultiCombobox.tsx`'s `quickAdd()` function and the surrounding
      render code (the "+ Add" row) now also changed on this branch, in
      the same functions `feature/combobox-focus` already rewrote for its
      focus/blur fix — expect a manual rebase when it's eventually merged.
      `Combobox.tsx` itself was untouched this time (Artist never uses it,
      only `MultiCombobox`).
      `feature/combobox-enter-create` (2026-12-07) changes only the `"Enter"`
      case of `onKeyDown` in `Combobox.tsx` and `MultiCombobox.tsx`. Its hunks
      do not overlap the focus, blur, and mousedown hunks of `feature/combobox-focus`. A
      trial merge (`git merge-tree`) conflicts in `MultiCombobox.tsx` on the
      import line only, from `forceCapitals` vs. `stopFocusShift`, not on the
      Enter case. `Combobox.tsx` merges cleanly. `tasks/todo.md` also conflicts
      on a trial merge, because both branches edit it.
- [x] **Enter-to-create debounce-staleness window — now guarded**
      (`Combobox.tsx` / `MultiCombobox.tsx`, found during
      `feature/combobox-enter-create`'s final review, 2026-12-07; fixed
      2026-12-09, `/code-review` finding #3). Enter's no-highlight branch
      now no-ops while a `searchPending` ref — true from the moment a
      query change schedules the debounced search until that query's own
      fetch resolves — is still true, instead of acting on `items` that
      may still belong to an earlier query. Tested in both
      `Combobox.test.tsx` and `MultiCombobox.test.tsx` ("type then Enter
      immediately, before the debounce fires"); the Playwright
      Enter-to-create helper (`e2e/admin-add-product.spec.ts`) now waits
      for the "+ Add" option to render before pressing Enter, for the
      same reason.
- [x] **Supplier quick-add, add-product form only** (2026-12-29) —
      `ProductForm.tsx`'s Leverancier field now works like Artist/Label
      (click or Enter-to-create). `POST /api/admin/suppliers` does a
      case-insensitive duplicate check (`findFirst` + `mode: "insensitive"`,
      no `normalizedName` column — verified empirically against
      `antenne_tilburg_e2e_scratch` that this isn't `ILIKE` wildcard
      matching), with a distinct 409 message for a match against an
      *inactive* supplier (no auto-reactivate). The two Labels-page supplier
      pickers (`ReferenceSection.tsx`) are unchanged — `allowCreate={false}`
      stays. See `docs/features/supplier-active-status.md`.
- [ ] **Localize API error messages.** Every admin API error message (the
      "already exists" family, `DANGLING_SUPPLIER_REFERENCE_ERROR`,
      `INACTIVE_SUPPLIER_REFERENCE_ERROR`/`INACTIVE_SUPPLIER_DUPLICATE_ERROR`,
      etc.) is English-only today regardless of the admin's `locale`
      setting — the `t()` i18n system only covers UI copy, never server
      response bodies. Not addressed as part of the 2026-12-29 supplier
      quick-add change; a real fix needs the locale threaded from the
      session into every route that returns one of these.
- [ ] **`glob`/`minimatch` Dependabot findings (medium), not fixed — need an
      `overrides` entry, declined for now (2026-12-05, re-verified
      2026-12-18).** `glob@13.0.7` (GHSA-c6wh-w8c3-cv3g,
      GHSA-qxr8-q827-836c; CVE-2026-144291, CVE-2026-137196) is capped
      below the 14.0.6 fix by `@sentry/bundler-plugins`'s own declared
      `^13.0.6` range. `minimatch@10.2.6` (GHSA-c859-jr93-m5j4,
      GHSA-g3hv-75wg-m249; CVE-2026-140006, CVE-2026-118764 — fixed at
      11.0.8 and 11.0.1 respectively) is capped below those fixes by
      `@stryker-mutator/core`'s `~10.2.4` and `@ts-morph/common`'s
      `^10.0.1` ranges. Both are major-version bumps for the affected
      package, reachable only via `overrides`, and both are
      build-time-only in every path that reaches them (Sentry's webpack
      sourcemap-upload plugin at `next build` time; Stryker/ts-morph/
      typescript-eslint at dev/test time) — never executed by the running
      `next start` server. Below the `npm-audit` CI gate's
      `high`/`critical` threshold either way.
      **2026-12-18 retry:** `npm update @sentry/nextjs
      @stryker-mutator/core @stryker-mutator/vitest-runner
      @amiceli/vitest-cucumber eslint-config-next typescript-eslint`
      (their latest versions within each package's existing `^range`, no
      `package.json` change) bumped `@sentry/nextjs` 10.70.0→10.78.2 and
      `typescript-eslint` 8.72.1→8.76.0 — which did pull a fixed
      `minimatch@11.0.18` into *its own* subtree — but left `glob@13.0.7`
      (via `@sentry/bundler-plugins`) and `minimatch@10.2.6` (via
      `@stryker-mutator/core` and `@ts-morph/common`) unchanged; their
      latest non-major releases still declare the same capped ranges.
      Reverted (`git checkout -- package-lock.json`) since the advisories
      weren't actually resolved. Revisit when `@sentry/bundler-plugins`,
      `@stryker-mutator/core`, or `@ts-morph/common` raise their own caps
      to allow glob 14 / minimatch 11 without an override.
- [ ] **`.github/workflows/ci.yml`'s `ci` and `e2e-smoke` jobs duplicate
      their Postgres service block, `Enable pg_trgm`, and `Apply
      migrations` steps byte-for-byte** (flagged by `/code-review` on
      `feature/e2e-add-product-smoke`). A future change to the Postgres
      version or migration step order applied to one job could silently
      not reach the other. No shared GitHub Actions definition
      (composite action / reusable workflow) exists yet for this — worth
      doing deliberately, not mid-review. Declined for this round.
- [ ] **`e2e-smoke`'s `npx playwright install --with-deps chromium` step
      runs the full OS-dependency `apt-get` install every run, even on a
      cached browser-binary hit** (same `/code-review`) — `actions/cache`
      only caches `~/.cache/ms-playwright`, not the apt packages
      `--with-deps` installs, so the cache only saves part of the step's
      cost. Declined: Playwright's own docs recommend keeping
      `--with-deps` unconditional for reliability (an image update could
      otherwise silently drop a needed lib), and apt-get over
      already-present packages is typically fast — not worth a
      conditional-install mechanism for a marginal saving.
- [x] **Flaky test: `components/ui/Combobox.test.tsx` — "searches the server
      as the user types, debounced"** (found 2026-12-02; see history
      above). Fixed on `feature/e2e-add-product-smoke` (2026-12-05) by
      switching the test to `vi.useFakeTimers({ shouldAdvanceTime: true })`
      with `userEvent.setup({ advanceTimers: vi.advanceTimersByTime })`,
      cleanup in `try/finally` so a thrown assertion can't leak fake timers
      into later tests. Verified with 20 isolated reruns of the test file
      and 5 full-suite reruns, all clean.
- [ ] **Go-live: configure stdout log retention.** `lib/log/log.ts`
      (`feature/observability-logging`) writes structured JSON to
      `console.log`/`console.error` only — no app-side file I/O, by design
      (see `docs/features/observability-logging.md`'s "Log destination").
      On the eventual self-hosted VPS/Docker deploy, set the Docker
      `json-file` logging driver's `max-size`/`max-file` (e.g. `--log-opt
      max-size=10m --log-opt max-file=10`), or the journald equivalent if
      running under systemd directly, so retention is long enough to be
      useful before logs roll off. No deploy config exists in this repo
      yet (CI only runs tests) — do this when one is written.
- [ ] **Reference-entity normalized-name unique index (parked).** Artist/Genre/
      Label/ProductType got a non-unique `normalizedName` lookup column +
      app-level dedupe check (`lib/reference-dedupe.ts`) in STEP 5b
      (`docs/qa/claude-code-prompts-revised-5-6.md`) — a real DB unique index
      can't be added yet because existing data already has case/`&`-variant
      duplicates (confirmed via the backfill: e.g. "BIOSPHERE" / "Biosphere",
      "BOB MARLEY & THE WAILERS" / "BOB MARLEY AND THE WAILERS"). Once the
      separate existing-duplicate merge task has run and verified zero
      remaining normalized collisions, add `@@unique([normalizedName])` to
      all four models and drop the app-level check (or keep it as a
      pre-check for a friendlier 409 message ahead of the DB error).
- [ ] **Pre-scale task** — Move blog/post uploads from `public/uploads` to Hetzner Object
      Storage (only the `/api/admin/uploads` handler changes; the returned URL is the
      contract). Fine on a single instance for now; needed before scaling out / a real
      deploy. Add image deletion/GC (orphaned uploads currently accumulate).
      See `docs/features/blog-photos.md`.
- [x] **Upgraded React 18.3.1 → 19.** No client-component changes were needed;
      `tsc` + full test suite + `next build` all green. Deduped the `/blog/[slug]` and
      `/stock/[id]` double queries with `React.cache()`. `docs/features/react-19-upgrade.md`
- [x] **Migrated next-auth v4 → v5 (Auth.js)** — clears the `react ^18` peer warning;
      split Edge-safe config for the middleware. `docs/features/next-auth-v5.md`
- [ ] **Flaky tests found during the artist-page feature's full-suite verification
      (2026-12-29).** `components/admin/AdjustStockForm.test.tsx` — "is collapsed by
      default, showing only the trigger button" — and `components/admin/ProductForm.test.tsx`
      — "a failed create after a successful one clears the stale confirmation instead of
      showing both" both failed, then passed on an unmodified rerun; a third ProductForm
      case ("a failed create leaves the entered data in place, shows no confirmation, and
      only disables Save while the request is pending") also failed once in the same
      investigation. Confirmed unrelated to the artist-page change (still failed against
      `git stash`'d, unmodified `master`) and confirmed clean when rerun in isolation.
      Suspected cause: CPU contention — a real-browser check (Chrome, via the
      claude-in-chrome extension) was running at the same time. Fix: find out if any of
      these fail again with nothing else running on the machine.
- [ ] **Pagination tiebreaker.** `getCatalogPageBySearch` and `getArtistCatalogPage`
      (both in `lib/catalog.ts`) sort with no unique tiebreaker column, so two products
      sharing a sort value can swap pages between requests. Fix: add one extra tiebreaker
      column (e.g. `id`, or `createdAt, id`) to both queries' `ORDER BY`, then re-run
      `scripts/verify-scale.ts` and `scripts/verify-artist-page-scale.ts` to confirm.
      Flagged by `/code-review` on the artist-page branch as pre-existing in
      `getCatalogPageBySearch`, left unfixed there as out of scope (2026-12-29).

### Security
- [x] OWASP Top 10 full-source audit (2026-07-09) —
      `docs/security/owasp-audit-2026-07-09.md`
- [x] Subscriber emails encrypted at rest (AES-256-GCM + keyed hash) —
      `docs/features/email-encryption-at-rest.md`. **Deploy note:** set
      `EMAIL_ENCRYPTION_KEY`, then run
      `npx tsx --env-file=.env scripts/encrypt-subscriber-emails.ts` once.
- [x] Medium findings fixed: security headers, login rate limiting,
      XFF-spoofable signup limiter — `docs/features/owasp-medium-fixes.md`
- [ ] Contract migration after prod backfill: verify zero `emailHash IS NULL`
      rows, then `ALTER COLUMN "emailHash" SET NOT NULL` (closes the
      transitional nullable state for good)
- [ ] Re-check the `brace-expansion`/`minimatch` advisory (9 `high` npm
      audit findings, assessed dev-only/non-exploitable, not fixed) after
      any future `eslint`, `@eslint/*`, or `eslint-config-next` bump —
      `docs/features/security-dependency-updates.md`
- [ ] **Known transient vulnerability, not actioned:** `postcss-selector-parser`
      <7.1.6 (`GHSA-rj75-hqrm-r3gf`, moderate) via `tailwindcss@3.4.19` →
      `^6.1.2`, resolving to `6.1.4` (the last 6.x release — the fix only
      shipped on the unrelated 7.x line). Only a Tailwind v4 major bump
      resolves it. Assessed non-exploitable (build-time only, never parses
      user input) and doesn't need a CI allowlist entry — moderate severity
      and dev-scoped are both already outside `check-npm-audit.mjs`'s
      `high`/`critical` + `--omit=dev` gate. Revisit alongside any future
      Tailwind v4 migration — `docs/features/security-dependency-updates.md`.
- [ ] **Known transient vulnerability, blocked upstream:** `deepmerge-ts`
      <8.0.0 (`GHSA-ggr8-5vv4-36mx`, high) via `prisma` → `@prisma/config`.
      Checked every Prisma release from `6.19.3` through the latest stable
      major (`7.9.1`) — `@prisma/config` still pins `deepmerge-ts@7.1.5` in
      all of them, so no Prisma upgrade (breaking or not) fixes this; it's
      on Prisma to bump their own dependency. Assessed non-exploitable in
      this app's runtime (the vulnerable merge only runs inside the
      `prisma` CLI against this repo's own trusted `prisma.config.ts`, never
      in the deployed Next.js server). Allowlisted by package name in
      `scripts/check-npm-audit.mjs` so CI passes on this one known cascade
      while still failing on any other high/critical finding. Re-check with
      `npm view @prisma/config@<new-version> dependencies` after any future
      Prisma bump — `docs/features/security-dependency-updates.md`.
- [ ] **Prisma 7 evaluation — pre-go-live, evaluate only, no upgrade.**
      `npm audit` offers `prisma@7.10.1` as the fix for the
      `deepmerge-ts`/`@prisma/config`/`prisma`/`effect` cascade — now four
      allowlisted entries in `scripts/check-npm-audit.mjs`, all expiring
      2027-01-31 together. Major version change, not a drive-by bump:
      evaluate breaking changes before go-live, but do not upgrade as
      part of this item — a separate, deliberate upgrade decision once
      evaluated.

### Code quality
- [x] Public /stock redesign (2026-08-24) — replaced the flex-row list
      with a sortable Type/Artist/Title/Label `<table>` per DESIGN.md's
      "Stock Table" motif (`?sort=&order=`, aria-sort + ▲/▼ indicator);
      removed the public In Stock Only toggle and JUST IN badge; `/stock`
      now always in-stock-only again (out-of-stock rows have no detail
      page). `buildCatalogOrderBy` gained `type`/`title` sort keys.
- [x] Admin UI polish (2026-08-24) — `/admin/catalog`'s "In Stock Only"
      filter now defaults ON (was off; `?instock=false` opts out); catalog
      list rows use a fixed-column grid so quantity/price/action buttons
      align across rows; `ReferenceSection` (Genres/Labels/Artists/Product
      Types) gets a tinted search/add panel, a heavier Add button, and
      the same fixed-column Edit/Delete alignment.
- [x] "In Stock Only" filter (2026-08-24) — `?instock=true` toggle added
      to `/admin/catalog` and public `/stock`, originally default off (see
      the entry above — admin's default later flipped to on). Out-of-stock
      rows on `/stock` are not clickable (the detail page 404s them by
      design) and carry an Out of Stock badge instead.
- [x] Removed the condition (NEW/SECONDHAND) badge from `/admin/catalog`'s
      product rows (2026-08-24) — display-only; `product.condition` is
      still stored and still editable on the product form.
- [x] Full-codebase code review (Phase 3, 2026-07-09/10) — 1 High + 5 Medium
      fixed; report `docs/security/code-review-2026-07-09.md`
- [x] Shared `apiSend` + `useAsyncAction` for admin fetch error handling — all
      admin mutations now fail visibly; `docs/features/admin-fetch-error-handling.md`
- [x] Admin nav restructure (2026-08-17) — Labels/Artists/Genres/Product
      Types/Suppliers get direct Catalog sub-nav links instead of a single
      "Reference data" link; Suppliers moved (route + nav) from Settings to
      Catalog. `/admin/catalog/reference` split into a shared
      `ReferenceDataView` + 4 per-section routes that auto-focus/scroll on
      load — `docs/sessions/2026-08-17.md`
- [x] Admin artist catalog page (2026-12-29) — each artist name on
      `/admin/catalog` links to `/admin/catalog/artists/[id]`: that
      artist's products, same table/toggle as the catalog list. A
      compilation's real contributors live only in the free-text
      `contents` field (no schema/form change) — the page's query
      matches via the real `ProductArtist` link OR a whole-entry match
      against `contents`. `docs/features/admin-artist-page.md`.
- [x] Remove Slug/SEO title/SEO description from the blog post admin form
      (2026-12-29) — data stays in the database, no schema change;
      `PostInput.slug`/`seoTitle`/`seoDescription` became optional so an
      absent key means "leave as is" on PATCH, same rule as
      `lib/supplier-input.ts`'s `contact`. POST now resolves a title
      collision itself (`-2`, `-3`, ...) since the admin can no longer
      work around one by hand. `docs/features/admin-blog-posts.md`.

### Auth hardening
- [ ] Change seeded placeholder passwords (`changeme123` in `prisma/seed.ts`);
      document real credential handoff — **required before any deploy**
- [x] Server-side session re-check (getServerSession) on every admin mutation —
      already implemented: `requireAdmin` guards all `/api/admin/*` handlers (incl.
      managed lists via the `reference-crud` factory), `withAuth` middleware gates
      admin pages; unit-tested (`lib/api-auth.test.ts`)

### SEO
- [x] Dynamic sitemap.xml (static + published posts + in-stock products); robots.txt
      verified — `docs/features/seo-sitemap.md`
- [x] Per-entity generateMetadata on all public pages (posts use seoTitle/seoDescription;
      products use description; home + static pages have metadata) —
      `docs/features/seo-sitemap.md`. PageSeo-table overrides still pending (below).
- [ ] Admin editor for per-page/product/post SEO metadata (PageSeo + entity seo fields),
      and wire PageSeo fallbacks into the static pages' metadata. Note:
      post seoTitle/seoDescription lost their form fields on 2026-12-29
      (data stays, see Code quality above) — if this item ever ships a
      post editor, it starts from no UI, not from restoring one.

### Social cross-posting (later phase — see plan §Social cross-posting)
- [ ] Meta Graph API publish hook on post publish (Facebook Page + Instagram)
- [ ] Meta app review for pages_manage_posts / instagram_content_publish
- [ ] Test via Meta sandbox app until approved

### Purchasing (future phase — built for later, not now)
- [ ] orders + order_items tables
- [ ] Mollie checkout (iDEAL first, PayPal later)

### Testing
Done — Vitest runner + `run-tests` skill in place; 1621 tests as of the
supplier quick-add change, 2026-12-29 (+15 net over the 1606-test `master`
baseline immediately before it, confirmed by running the full suite before
and after via `git stash`/`git stash pop` rather than trusting the stale
"1441" figure below, which predates several unlogged intervening merges:
3 new cases in `app/api/admin/suppliers/suppliers.test.ts`, 3 in
`components/admin/ProductForm.test.tsx`, and 9 from 3 new Gherkin scenarios
in `features/suppliers.feature` — vitest-cucumber counts each Given/When/Then
step as its own test, hence 3 tests per scenario). 1441 tests as of
`feature/force-capitals` (merged to `master`) (+60 net over the 1381-test
`feature/e2e-add-product-smoke` baseline: `lib/force-capitals.test.ts`,
`lib/uppercase-names.test.ts`, `components/ui/
use-caret-preserving-uppercase.test.tsx`, plus new/updated cases across
`lib/product-input.test.ts`, `lib/reference-crud.test.ts`,
`app/api/admin/artists/route.test.ts` and `[id]/route.test.ts`,
`lib/resolve-artists.test.ts`, `app/api/admin/products/products.test.ts`,
`components/admin/ProductForm.test.tsx`, `components/ui/
MultiCombobox.test.tsx`, `components/admin/ReferenceSection.test.tsx`, and
a new scenario in `features/admin-product.feature` — 1426 after the first
`/code-review` round; two further rounds added 15 more, covering the
no-op-vs-same-identity rename-guard distinction and the consolidated
`resolveProductArtists` ambiguity handling. Stryker mutation score ~81.19%
(≥80% gate; 82.50% on covered-code-only denominator). See
`docs/features/uppercase-names.md`), 2026-12-06. 1381 tests as of
`feature/e2e-add-product-smoke` (+6 net over the 1375-test
`feature/remember-supplier` baseline: `lib/assert-scratch-database.ts`'s
own 6-case test file. The Combobox debounce fix and the new Playwright
spec add no Vitest cases — the fix changes an existing test's timer
strategy without adding one, and the Playwright spec runs under its own
runner (`npm run test:e2e`), excluded from this count via
`vitest.config.ts`'s `exclude` list; see `docs/features/e2e-smoke-test.md`
for that layer's own coverage), 2026-12-05. 1375 tests as of
`feature/remember-supplier` (+31 net over the 1344-test
`chore/remove-product-cover-image` baseline: `lib/supplier-memory.ts`,
`lib/resolve-supplier.ts`, and `lib/product-errors.ts`'s own test files,
plus the new `describe("remembered supplier")` block in
`ProductForm.test.tsx` and three new `products.test.ts` cases for the
supplier pre-check. The Combobox/MultiCombobox focus/blur rework that
came up during this branch's review and browser-check rounds was split
out to `feature/combobox-focus` (parked, not merged — see Platform/tech
debt above) and contributes no tests here. See
`docs/features/remember-supplier.md`), 2026-12-04. 1344 tests as of
`chore/remove-product-cover-image` (-7 net vs. the 1351-test
`feature/admin-add-product-landing` baseline — the dedicated cover-image
tests removed in `lib/product-input.test.ts` (1),
`components/admin/ProductForm.test.tsx` (4), and
`app/api/admin/products/products.test.ts` (1), minus the two tests that
had the `coverImage` assertion stripped out rather than removed outright.
See `docs/features/remove-product-cover-image.md`), 2026-12-03. 1351
tests as of
`feature/admin-add-product-landing` (+7 net over the 1344-test `master`
baseline: admin index redirect, new-product-page default-productType
found/missing cases, and `ProductForm` create-mode confirmation/reset/
focus/stale-banner-clearing cases. See
`docs/features/admin-add-product-landing.md`), 2026-12-02. 1179 tests as of
`feature/observability-logging` (+54 net: structured logging groundwork —
`proxy.test.ts`, `lib/log/{events,log,context,redact}.test.ts`, plus new
logging-behavior cases added to `lib/authorize.test.ts`,
`app/api/catalog/route.test.ts`, `lib/stock.test.ts`,
`lib/reference-crud.test.ts`, `lib/customer-orders.test.ts`,
`lib/email/send.test.ts`, `app/api/newsletter/route.test.ts`, plus a
`proxy.test.ts` cross-check guarding against `proxy.ts`'s matcher and
`isProtectedAdminPath` drifting apart (a multi-angle `/code-review`
finding). See `docs/features/observability-logging.md`), 2026-10-28.
1125 tests as of
`fix/newsletter-parity-gfm` (+24 net: Unit 3 — newsletter preview/send parity
(N5), autolink + structural line breaks (N2), stacked footer address block
(N1) — plus CO1, GFM task lists/autolink on `PostBody`. See
`docs/features/newsletter-parity-and-postbody-gfm.md`), 2026-10-20. 1101
tests as of `chore/migration-cleanup-and-lessons` (+9 net:
`lib/clean-migration.test.ts` — the Prisma migration drift auto-strip tool
from the 2026-10-18/19 self-audit), 2026-10-19. 1092 tests as of
STEP 5 (Unit 2: reference-entity shared behaviour — search-into-add/success
messages/product-list links, app-level near-duplicate blocking, Artists'
fuzzy "did you mean"), 2026-10-18 (+44 net: `lib/reference-dedupe.test.ts`,
`lib/backfill-normalized-names.test.ts`, `lib/artist-fuzzy-match.test.ts`,
plus new/updated cases across `reference-crud.test.ts`, the Artists/Labels/
products route tests, `ReferenceSection.test.tsx`, and `catalog.test.tsx` —
includes the `@code-reviewer` close-out pass's unchanged-name-skip,
unauthenticated-case, and P2002 coverage. See
`docs/features/reference-entity-shared.md`). 1048 tests as of the
initial-stock-visibility feature + Round 2 QA units (order management,
customer orders, DYMO label gap), 2026-10-15. 972 tests as of the
public /stock redesign, 2026-08-24 (net -7 vs. admin UI polish's 979 —
the toggle/JUST IN/out-of-stock test cases it removed outnumbered the
new sort/table-column cases it added; the removed behavior is genuinely
gone, not undertested). 979 tests as of the
admin UI polish, 2026-08-24 (net 0 — style-only except the default-value
flip on `/admin/catalog`'s instock param, which updated existing
assertions in place rather than adding new ones). 979 tests as of the
"In Stock Only" filter, 2026-08-24 (+12 net: the toggle/default tests on
`/admin/catalog` and `/stock`, `getLatestProducts`'s new `onlyInStock`
param, and the `/code-review`-fix regression tests — out-of-stock rows
not linking + an Out of Stock badge, admin's Clear link preserving
`instock`). 967 tests as of removing
the admin catalog condition badge, 2026-08-24 (+1: asserts NEW/SECONDHAND
text no longer renders on `/admin/catalog` rows). 966 tests as of the
Product ↔ Genre many-to-many change, 2026-08-21 (+22 net: `lib/resolve-genres.ts`'s
own suite, plus updated fixtures across every consumer touched — no new
behavior tests beyond `resolve-genres` and the multi-genre `product-input`/
`catalog` cases, since most of the diff is a shape change to already-tested
behavior). 944 tests as of the
legacy data migration script, 2026-08-21 (+12 for `lib/mysql-dump-parser.ts`
— the pure tuple-extraction module; the migration script itself has none,
per that task's own explicit instruction, verified instead via `--dry-run`
against the real dump). 932 tests as of Various
Artists / compilation support, 2026-08-20 (+26 net: `parseProductInput`/
`toProductData`, `resolveVariousArtists`, the VA-aware POST/PATCH product
routes, the artist-rename guard, `searchProductIds`'s `contents` matching,
`ProductForm`'s checkbox/textarea toggle, and the `/stock` list + detail
page display rules). 906 tests as of the
label-search fix, 2026-08-18 (+1 for `searchProductIds`'s new `Label`
`EXISTS` clause; see `docs/features/fuzzy-search.md`). 905 tests as of the
admin nav restructure, 2026-08-17 (+16 net: 8 nav-link tests across the
Catalog/Settings layouts, 6 for `ReferenceDataView`/per-section route
focus behavior, 2 for `ReferenceSection`'s new `focused` prop). 893 tests (as of
hardening public input fields, 2026-08-14; +4 for `lib/newsletter-input.ts`'s
email length cap, control-character stripping, and (`/code-review` finding)
Unicode bidi-control/zero-width stripping). 889 tests as of the
newsletter retry queue, 2026-08-13; +14 net for `confirmEmailSentAt` +
the unified graceful-degradation signup contract, the new
`POST /api/admin/newsletter/retry-pending` route, `RetryPendingButton`,
the subscriber-list badge states, and two `/code-review` regression tests
— the retry-eligibility age cutoff and the send-succeeded-but-DB-write-failed
counting fix). 875 tests as of adding Sentry error
monitoring, 2026-08-12; +4 of those for `lib/sentry-scrub.ts`'s
email-redaction helper, incl. its fail-safe-on-serialization-failure path —
no tests for the Sentry init/config files themselves, per that task's scope.
Covers managed-list delete
guards, `authorize()`, notice active-window logic, fuzzy search, uploads,
markdown rendering, sitemap, the public catalog API, Schema.org structured
data, Dymo label XML generation, reference-data typeahead search,
product-driven quick-add ordering, the grouped orders overview, the monthly
transactions ledger, the shared `withTimeout` helper, and the public/admin
flows. (842 as of the order & transaction system redesign, 2026-08-07 —
+29 for external-call timeouts: `lib/with-timeout.ts`, the Resend/DYMO
timeout tests, and the newsletter route's timeout-vs-real-failure test.
789 as of the reference page typeahead, 2026-08-06; 739 as of the New
Arrivals overhaul, 2026-08-05, down from 781 — expected, see that entry's
history; +30 for Dymo label printing, +20 for the reference page typeahead,
+53 net for the order & transaction redesign, which also deleted the old
manual-order route/component tests per its Test Contract.)

### QA backlog
Open items surfaced by the Oct 2026 QA round that never made it onto this
list. Not go-live blockers on their own — see `docs/go-live-checklist.md`
for what actually gates launch.

- [ ] **Custom 404 page.** No `app/not-found.tsx` exists; falls back to the
      bare Next.js default. Source: `docs/qa/claude-code-handover.md`
      (Unit 5), `docs/qa/claude-code-prompts-sequence.md` (STEP 8),
      `docs/qa/qa-checklist.md` item 7.
- [ ] **Required-field indicators in admin forms.** No `aria-required`/
      asterisk markers anywhere in `components/admin/`. Enumerate which
      fields are actually required from schema/validation before marking.
      Source: `docs/qa/claude-code-handover.md` (Unit 6),
      `docs/qa/claude-code-prompts-sequence.md` (STEP 9).
- [ ] **Admin user management — decision needed.** No `POST
      /api/admin/users`; admins still exist only via the seed. Decide:
      build add/remove/reset-password in admin, or stay seed-only. Source:
      `docs/qa/claude-code-handover.md` ("Decision needed"),
      `docs/qa/claude-code-prompts-sequence.md` ("Pending decisions"),
      `docs/qa/qa-checklist.md` item 17.
- [ ] **Blog image findings F1–F4, all still open.** F1: inserted image
      lands nested inside the paragraph's `<p>` (`lib/markdown.ts`'s
      `imageMarkdown`/`insertAt` add no blank-line padding). F2: the post
      editor has no preview pane at all, so it never shows the
      just-inserted image back to the author. F3: uploads get a fresh
      `randomUUID()` filename with no content-hash dedup
      (`app/api/admin/uploads/route.ts`). F4: inserted images always get
      `alt=""` — no alt-text field in the editor. Source:
      `docs/qa/qa-findings-blog-images.md`.
- [ ] **N4 — move Subscribers under the Newsletter section.** Still at
      `/admin/settings/subscribers`; the newsletter compose UI lives at
      `/admin/content/newsletter/new`. Move, add a redirect from the old
      path, update nav + tests. Source: `docs/qa/qa-findings-newsletter.md`.
- [ ] **Run the QA checklist items that were never run.** Most of
      `docs/qa/qa-checklist.md` is still `[ ]` (sort columns, About/FAQ/
      Visit, wrong-password login, stock adjust, notices, opening hours,
      seed users, subscriber list, test send, mobile layout, a form
      validation error) — run these by hand before go-live. Source:
      `docs/qa/qa-checklist.md`.

## Done

- [x] Scaffolded Next.js 14 (App Router, TS) + Tailwind + Prisma + NextAuth
- [x] Prisma schema for all entities (User, Label, Genre, ProductType, Product,
      Post, Notice, OpeningHours, PageSeo, NewsletterSubscriber,
      WantListRequest) + generated client
- [x] NextAuth credentials auth (bcrypt, JWT sessions); `/admin/*` gated by
      middleware; seed with 2 admin users + reference data + opening hours
- [x] Admin shell: login, dashboard, placeholder pages for all 11 sections
- [x] Public shell: shared layout, header/footer (live hours), active-notices
      banner, placeholder pages for all routes
- [x] SEO baseline: robots.ts + sitemap.ts, per-page metadata
- [x] .env.example, updated CLAUDE.md + generate-route.md
- [x] Verified: prisma generate, tsc --noEmit, next build (26/26), next lint
