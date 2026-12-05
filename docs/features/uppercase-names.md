# Forced capitals (catalogue number, Artist names, Various Artists, release-artists text)

**Status:** branch `feature/force-capitals` — built, awaiting `/code-review`
(2026-12-05).

## Requirement

Agreed with DJ DMDN: these must always be stored and shown in CAPITALS
(letters only — digits and symbols unchanged):

1. Catalogue number / Catalogusnummer — `Product.catalogNumber`.
2. Artist names — the `Artist` entity's `name`, wherever created or edited.
3. The shared "Various Artists" entity's name (`lib/resolve-artists.ts`'s
   `VARIOUS_ARTISTS_NAME`) — **not** the "Diverse artiesten / Compilatie"
   UI checkbox label, which is display copy, not data (confirmed with the
   user; both candidates were found in code before asking).
4. `Product.contents` — the free-text field behind "Artiesten op deze
   release" / "Artists on this release", used only when `isVariousArtists`
   is true.

Label/Genre/Product Type/Supplier names are explicitly **not** in scope.

## The shared helper

`lib/force-capitals.ts`'s `forceCapitals(value)` is `value.toUpperCase()` —
plain JS, applied in TypeScript only, never a DB-level `UPPER()` or
trigger, so there is exactly one casing behavior everywhere. `toUpperCase()`
already applies Unicode's default case mapping (`ß` → `SS`); digits and
symbols are untouched because case mapping only ever affects letters.

## Where it's enforced

**Server (always, regardless of client):**
- `lib/product-input.ts`'s `parseProductInput` — `catalogNumber` and
  `contents`, shared by the product create and update routes.
- `lib/reference-crud.ts`'s `collectionHandlers` gained an opt-in
  `transformName?: (name: string) => string` option (default: identity —
  zero behavior change for Label/Genre/Product Type). Only
  `app/api/admin/artists/route.ts` passes `transformName: forceCapitals`.
- `app/api/admin/artists/[id]/route.ts`'s bespoke rename `PATCH`.
- `lib/resolve-artists.ts`'s `VARIOUS_ARTISTS_NAME` is now the literal
  `"VARIOUS ARTISTS"`.
- `scripts/migrate-legacy-data.ts` — a fresh legacy import comes out
  uppercase through the same `forceCapitals` helper (artist names already
  had their own `.toUpperCase()` normalization from the original
  legacy-migration work; swapped to the shared helper for one
  implementation. `catalogNumber` and the `contents`/`hints` backfill
  didn't have this before — added now).

**Client (as-you-type), via `components/ui/use-caret-preserving-uppercase.ts`:**
- `ProductForm.tsx`'s `#catalog-number` input and `#contents` textarea.
- `ReferenceSection.tsx`'s new/edit name inputs, gated by a new
  `uppercaseName?: boolean` prop (default `false`) — wired `true` only on
  `app/admin/catalog/artists/page.tsx`. Labels/Genres/Product Types are
  unaffected.
- `MultiCombobox.tsx`'s quick-add row text and POST body, gated by a new
  `uppercaseQuickAdd?: boolean` prop — wired `true` only on `ProductForm`'s
  Artists field, not Genres.
- **Deliberately not touched:** `Combobox.tsx` — Artist never goes through
  the single-select `Combobox`, only `MultiCombobox`, so no change was
  needed there at all. The live query/filter text in `MultiCombobox` is
  also deliberately left alone — only the quick-add preview and the
  create-time POST body are forced to capitals, per the instruction not to
  rework the combobox's own state.

Not CSS-only anywhere: every path above writes the uppercase value, client
display included.

## The caret-preserving hook, and why it's not in `lib/`

A controlled input that rewrites its own value on every keystroke moves the
caret to the end by default — React re-renders with the new value, and the
browser resets the caret unless the new selection is explicitly restored.
`use-caret-preserving-uppercase.ts` captures the caret position before the
rewrite and restores it after the re-render via a ref + layout effect.

Placed in `components/ui/`, not `lib/`: Stryker's `mutate` glob
(`stryker.config.mjs`) is `lib/**/*.ts` only, and a DOM-ref/caret-timing
hook is mostly unmeaningful to mutation-test — keeping it out avoids
dragging the ≥80% mutation-score gate down with noise instead of signal.

## Interactions checked

- **`normalizedName` / `findDuplicateByNormalizedName`**: no change needed.
  `normalizeReferenceName` already lowercases before comparing, so the
  dedupe check is already case-insensitive regardless of stored casing.
- **`artistDisplay`** (`lib/catalog.ts`'s `joinArtistNames`, consumed by
  `lib/rss.ts`): not a stored column — computed fresh from the live
  `Artist.name` on every read. Automatically correct once Artist rows are
  uppercase.
- **`Product.primaryArtistName`** (persisted, indexed): correct for free on
  every new save (set from `artists[0].name` at write time). For existing
  rows, resynced by `scripts/uppercase-names.ts`, mirroring the same resync
  the artist-rename route already does on every live rename.
- **`search_vector`** (GENERATED column over `title + description +
  contents` only — confirmed by reading the migration SQL and
  `lib/catalog.ts`'s `searchProductIds`): never included artist name or
  catalogue number. Artist/label/genre search is a separate raw-SQL
  `EXISTS` join using `ILIKE`/trigram `%`, both already case-insensitive.
  No change needed anywhere in search infrastructure.

## The legacy "VARIOUS ARTISTS" collision

`scripts/migrate-legacy-data.ts` and `docs/features/legacy-migration.md`
already document a legacy-imported `Artist` row literally named
`"VARIOUS ARTISTS"` (all-caps by the old system's own convention,
deliberately kept separate from the live canonical entity, unused for
linking). Once `VARIOUS_ARTISTS_NAME` became the literal `"VARIOUS
ARTISTS"`, these two rows became textually identical — a guaranteed
`Artist.name` unique-constraint collision.

A second, independent hazard: `resolveVariousArtists` used to `upsert` on
an *exact* `name` match. If a code deploy of the new constant and the
existing-data script's run on a database ever land out of lockstep, that
exact-match lookup stops finding the live row under either casing and
creates a *second* disconnected "shared" entity, forking future VA
products from existing ones. Fixed by looking the entity up by
`normalizedName` instead (`findFirst` + `create`, catching a `P2002`
concurrent-create race by re-fetching) — `normalizeReferenceName("Various
Artists") === normalizeReferenceName("VARIOUS ARTISTS")`, so the lookup
finds the same row regardless of which casing is currently stored. The
rename guard in `app/api/admin/artists/[id]/route.ts` got the same fix, for
the same reason.

`scripts/migrate-legacy-data.ts`'s artist-import loop now also skips
importing a row that normalizes to the same name as `VARIOUS_ARTISTS_NAME`
— a *future* re-import never recreates the dead row once it's removed (see
below), via a new opt-in `skipName` hook on the generic reference-table
importer (default: never skip — every other entity is unaffected).

## `scripts/uppercase-names.ts` — the existing-data migration

Core planning logic lives in `lib/uppercase-names.ts` (pure, dependency-free,
unit-tested — mirrors `lib/backfill-normalized-names.ts`'s split between a
testable core and a thin runnable wrapper). The script itself:

1. **Dry-run by default**; `--apply` writes.
2. Always prints the connected database's host and name, and the
   per-table/column counts it found.
3. **Step 1 — Various Artists cleanup**, before anything else: finds every
   `Artist` row that normalizes to `VARIOUS_ARTISTS_NAME`. If there's more
   than one, checks each one's real-time `ProductArtist` link count. Only
   when exactly one of them has zero links does it plan to delete that one
   — the others (and the ambiguous case of more than one dead duplicate, or
   more than one *linked* row) abort **this step only** with a clear
   message; the run continues. If this step is skipped or aborted, the
   generic collision detector in step 2 still catches the same legacy-vs-
   live pair as an ordinary collision and refuses to touch either row — a
   safety net, not a second way to resolve it.
4. **Step 2 — generic Artist uppercase**: groups every remaining row by
   what it would become under `forceCapitals`. A group of size 1 is either
   already correct or a safe rename. A group of size >1 (a genuine
   collision between two *different* rows) is reported by name and id and
   **both rows are left untouched** — never auto-resolved.
5. **Step 3 — `Product.catalogNumber` / `Product.contents`**: no collision
   risk (neither field is unique); straightforward "update if different."
6. **Step 4 — `Product.primaryArtistName` resync**: for every product whose
   position-0 artist was renamed in step 2, updates the denormalized
   snapshot to match.
7. Idempotent: every planner only returns rows that would actually change,
   so a second run (dry or applied) finds nothing left to do — verified
   empirically against the e2e scratch database (13 artists updated on the
   first `--apply`, 0 on the immediate re-run).
8. **`--apply` requires `--confirm-db=<name>`** exactly matching the
   connected database's name (not just the bare flag) — verified to refuse
   both a missing and a mismatched value.
9. Writes happen inside one transaction (the Various Artists delete, every
   artist rename, every `primaryArtistName` resync, every `catalogNumber`/
   `contents` update) — all or nothing.

### Local verification (already done, against the e2e scratch database)

```
npx tsx scripts/uppercase-names.ts                                            # dry run
npx tsx scripts/uppercase-names.ts --apply --confirm-db=antenne_tilburg_e2e_scratch
npx tsx scripts/uppercase-names.ts                                            # idempotency check
```
Result: 13 artists renamed, 11 `primaryArtistName` resyncs, 0 catalogue
numbers/contents (none had lowercase letters in that database), 0
collisions, no Various Artists duplicate present. Re-running immediately
after found 0 to update everywhere.

### Production run steps

1. **Take a database backup first.** Not optional.
2. `npx tsx scripts/uppercase-names.ts` against the production
   `DATABASE_URL` (dry run) — read the printed counts and samples. If any
   collisions are reported, resolve them by hand before proceeding
   (rename/merge/delete as appropriate) — the script will not guess.
3. `npx tsx scripts/uppercase-names.ts --apply --confirm-db=<the printed
   database name>`.
4. Spot-check a few renamed artists and catalogue numbers in the admin UI.
5. Added to `docs/go-live-checklist.md`'s Data section, including the
   re-run-after-any-fresh-legacy-import note.

## Tests

- `lib/force-capitals.test.ts` — unit + fast-check properties (idempotent;
  non-letter-only strings are fixed points; `ß` → `SS`).
- `lib/product-input.test.ts` — `catalogNumber`/`contents` forced to
  capitals, create and update.
- `lib/reference-crud.test.ts` — the opt-in `transformName` option; default
  (no transform) leaves Label/Genre/Product Type untouched.
- `app/api/admin/artists/route.test.ts` / `[id]/route.test.ts` — create and
  rename force capitals; the VA-rename guard still fires even when the
  stored row's casing currently differs from the constant (the
  merge-order-safety case).
- `lib/resolve-artists.test.ts` — `resolveVariousArtists` finds the entity
  by `normalizedName` regardless of its current casing, creates it under
  the literal uppercase name when absent, and recovers from a concurrent-
  create race instead of throwing.
- `app/api/admin/products/products.test.ts` — the VA product-save path
  updated for the `findFirst`/`create` shape and the uppercase literal.
- `components/ui/use-caret-preserving-uppercase.test.tsx` — the hook in
  isolation: transform applied, caret restored after a mid-string
  insertion.
- `components/admin/ProductForm.test.tsx` — typing lowercase into
  catalog-number/contents renders uppercase.
- `components/ui/MultiCombobox.test.tsx` — quick-add with
  `uppercaseQuickAdd` forces the row text and POST body; absent, Genres'
  usage is unaffected.
- `components/admin/ReferenceSection.test.tsx` — `uppercaseName` forces the
  new/edit inputs; absent, Labels/Genres/Product Types are unaffected.
- `lib/uppercase-names.test.ts` — every planner (collision detection,
  Various Artists cleanup decision tree, field planning, `primaryArtistName`
  resync, `--confirm-db` validation), plus a fast-check idempotency property
  for the field planner.
- `features/admin-product.feature` — a new scenario: quick-add a lowercase
  artist, save a product with it and a lowercase catalogue number, the
  catalog shows both in capitals.
- `e2e/admin-add-product.spec.ts` — a new step: type a lowercase catalogue
  number, insert a character mid-string, assert the value is uppercase and
  the caret landed right after the inserted character, not at the end — a
  real-browser check, since caret-restoration timing is exactly what jsdom
  can get subtly wrong. Re-run against the scratch database after this
  branch's changes: still green.
- `npm run test:mutate` run before merging — see the close-out for the
  reported score.

## Explicitly out of scope

Label/Genre/Product Type/Supplier names; the `productForm.variousArtists`
UI label text; any rework of `Combobox`/`MultiCombobox`'s focus/open/blur
state (parked on `feature/combobox-focus`); auto-resolving the legacy
Various Artists collision without a human decision when the zero-links
assumption doesn't hold; running `scripts/uppercase-names.ts --apply`
against any real dev/production database as part of this branch — only
after the user separately says so.

## Known future-merge cost

`feature/combobox-focus` (parked, not merged) already rewrites
`components/ui/Combobox.tsx`'s and `MultiCombobox.tsx`'s internals for its
focus/blur fix, including the `quickAdd()` function and the surrounding
render code this branch also touches in `MultiCombobox.tsx` (`Combobox.tsx`
itself needed no change here — Artist never uses it). Expect a manual
rebase/reconciliation when that branch is eventually merged.
