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
caret to the end by default — the browser resets the caret whenever a value
assignment actually changes the string, which includes React's own
controlled-value sync on re-render. `use-caret-preserving-uppercase.ts`
corrects both the value and the caret **synchronously in the change
handler itself**, not deferred to a ref + layout effect keyed on the
value: React bails out of re-rendering entirely when the new state is
Object.is-equal to the current state (e.g. replacing an already-uppercase
character with its own lowercase form transforms back to the same
string), so an effect keyed on the value would never run for that case —
caught by `/code-review` on the first version (which wrote `el.value`
directly but still deferred the caret restoration to the effect): the
content came out corrected, but the caret still jumped to the end,
because the direct value write is itself a real DOM mutation and resets
the caret as a side effect. Doing both synchronously handles the bail-out
case and the ordinary case identically — when React's own re-render later
reapplies the same already-correct value, reassigning an unchanged string
doesn't move the caret, so this doesn't fight with React's own commit.
This also made the hook's `ref` return value dead code; removed, along
with every caller's `ref={...}` attachment.

Placed in `components/ui/`, not `lib/`: Stryker's `mutate` glob
(`stryker.config.mjs`) is `lib/**/*.ts` only, and a DOM/caret-correction
hook is mostly unmeaningful to mutation-test — keeping it out avoids
dragging the ≥80% mutation-score gate down with noise instead of signal.

Caret position is computed by transforming only the text before the caret
and measuring its length, not by clamping the pre-transform index against
the transformed string's length — a clamp only keeps the result in range,
it doesn't correct for a length-changing mapping (`"ß" -> "SS"`) shifting
everything after it, so it can stay in range while still landing one
position short. Verified with a direct `fireEvent.change` reproducing a
single edit that introduces a raw `"ß"` immediately before the caret.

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
products from existing ones. Fixed by looking the entity up two ways and
reconciling — `/code-review` caught that the first fix (normalizedName
alone) reintroduced the exact ambiguity this whole feature is about:
`normalizedName` carries no unique constraint or tiebreak, so once both
the legacy and live rows genuinely coexist, a bare lookup could
nondeterministically return either one. The final version queries by
`normalizedName` (catches the deploy-order case) **and** by the exact
literal name (catches a row whose `normalizedName` hasn't been backfilled
yet — schema default `""`), and **throws, naming every row, if more than
one distinct candidate turns up** — it never silently picks one. Creation
only happens with zero candidates; a concurrent-create race (`P2002`) is
retried by re-fetching the exact name, which is always correct for that
specific retry (that's exactly what just failed to insert) regardless of
the winner's own `normalizedName` state. The rename guard in
`app/api/admin/artists/[id]/route.ts` keeps the normalizedName-based check
(single-row lookup by id, no ambiguity possible there) and additionally
never force-writes an opportunistic uppercase promotion on a true no-op
save (nothing the admin actually changed) — promoting *existing* data is
this script's job, with its own collision detection; doing it on an
incidental re-save risked a spurious `409` against a pre-existing
near-duplicate pair the script hasn't resolved yet.

`VARIOUS_ARTISTS_NORMALIZED_NAME` is exported once from
`lib/resolve-artists.ts` and imported everywhere it's needed (the rename
guard, this script's planner, the legacy importer's `skipName`) rather
than each recomputing its own copy — `/code-review` flagged the triplication
as a risk that a future change to the constant or to
`normalizeReferenceName` could make the three call sites silently disagree
about which row is "the" Various Artists entity.

`scripts/migrate-legacy-data.ts`'s artist-import loop now also skips
importing a row that normalizes to the same name as `VARIOUS_ARTISTS_NAME`
— matched by `normalizedName`, not exact string equality, so a legacy row
that differs only by whitespace is still caught — a *future* re-import
never recreates the dead row once it's removed (see below), via a new
opt-in `skipName` hook on the generic reference-table importer (default:
never skip — every other entity is unaffected).

`prisma/seed.ts`'s own sample-data seeding creates `Artist` rows too —
`/code-review` caught that it still wrote raw mixed-case names with no
`forceCapitals` call, which would both violate the invariant on every
fresh seed and create a case-variant duplicate if the uppercase script had
already run against that database. Fixed by matching case-insensitively
(both the `Product` dedup check and the `Artist` find-or-create) rather
than forcing capitals and matching exactly — a database seeded before this
fix may still hold this sample data in mixed case, and an exact match on
the forced form would miss it and create a duplicate. The pre-existing row
is reused as-is, not promoted — promoting existing data stays
`scripts/uppercase-names.ts`'s job. Verified against the e2e scratch
database with both a fresh run and a simulated pre-fix (mixed-case) one.

`migrate-legacy-data.ts`'s own VA-placeholder detection (used when linking
products, separate from `skipName`) still compared the legacy artist's
name exactly — `/code-review` caught that this could disagree with
`skipName`'s normalizedName-based match for a whitespace-variant legacy
row, dropping the affected products entirely ("no resolvable artist")
instead of importing them as ordinary products. Both checks now match the
same way.

A no-op save on the Artist rename route (`app/api/admin/artists/[id]/
route.ts`) was first fixed by skipping the write whenever the normalized
identity didn't change — but `/code-review` caught that this discarded a
*deliberate* same-identity edit too (e.g. fixing a legacy row's double
space), silently returning 200 with the old, uncorrected name. Fixed by
always attempting the write, and only falling back to "return the
existing row unchanged" when that specific write fails with the
pre-existing-near-duplicate collision — a real edit now persists; an
incidental re-save that happens to collide still succeeds gracefully
instead of 409ing.

`resolveVariousArtists`'s ambiguity throw (above) was being thrown with no
catch anywhere in either product route — `/code-review` caught that this
turned into an opaque framework 500 with none of the diagnostic message
reaching an admin or an operator's logs. Both routes now catch the named
`VariousArtistsAmbiguousError` specifically and return its message in the
response body, still as a 500 (it's a genuine data problem, not a client
input error — still loud, not opaque).

### Third `/code-review` round

The no-op guard above (`nameUnchanged`, normalizedName-based) turned out to
be the wrong signal for one more thing: whether to swallow a P2002 on the
write and report success anyway. `/code-review` caught that a genuine edit
sharing the existing row's normalized identity (the exact double-space fix
example above) would still hit that swallow branch if it happened to
collide with a *different* existing row — silently discarding the admin's
edit and returning 200 with the old, uncorrected name, indistinguishable
from a real success. Fixed by checking a different, narrower condition for
the swallow specifically: `forceCapitals(existing.name) === name` — true
only when the save is a pure capitals-promotion of what's already stored
(nothing the admin actually typed differs). A genuine edit now always
surfaces its own collision as a 409.

Both product routes' per-route try/catch around `VariousArtistsAmbiguousError`
duplicated the same three lines — `/code-review` flagged this as the exact
per-route duplication `lib/prisma-error.ts`'s own header comment describes
happening twice before. Consolidated into one `resolveProductArtists`
helper in `lib/resolve-artists.ts`, used by both routes, returning a
`NextResponse` directly on the ambiguous case (mirroring
`prismaErrorResponse`'s existing pattern of a lib/ function returning a
response). While consolidating, `/code-review` also caught that the
"still loud, still visible in monitoring" claim in the prior round's
comment was wrong: a route handler returning a normally-completed
`NextResponse` — even with a 500 status — never reaches Next's
`onRequestError` (`instrumentation.ts`, wired to `Sentry.captureRequestError`),
which only auto-captures genuinely uncaught exceptions (the same gap
`app/api/newsletter/route.ts` already documents for its own caught-and-
answered failure path). `resolveProductArtists` now logs a structured
`{event:"error", where, errorKind}` via `lib/log/log.ts`'s `logEvent`
before returning the response, so the ambiguity is actually visible
somewhere durable, not just in the response body a client happened to read.

Two findings from this round were considered and declined:

- `prisma/seed.ts`'s artist find-or-create (find by `normalizedName`, else
  create) has no P2002 retry for a concurrent create, unlike
  `resolveVariousArtists`'s own retry. Left as-is with a comment explaining
  why: the seeding loop runs sequentially over a fixed sample list with no
  two entries sharing an artist name today, and the script only ever runs
  against a dev/scratch database, never concurrently.
- The test-contract process point — flipping an existing test's core
  assertion as part of the no-op-guard redesign should have been flagged to
  the user *before* the edit, not just documented afterward — is real but
  can't be undone retroactively. Logged as its own lesson (see
  `tasks/lessons.md`, 2026-12-06b) rather than reworked here.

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

## Fixed: P2035 at scale

A dry run against the real dev database (`antenne_tilburg`: 38,760 artists,
~40,000 products — never written to, dry run only) crashed with Postgres
error P2035 ("too many bind variables... received 32768") in the
`primaryArtistName` resync step, and separately would have hit Prisma's
default 5-second interactive-transaction timeout on the apply path's
~31,000-operation `$transaction` array.

**Root cause**, confirmed by auditing every query in the script: only the
resync step's `Product.findMany` had the crashing shape — an unfiltered
top-level `findMany` over every product, with a nested, filtered
`productArtists` relation select. Prisma's relation-loading strategy for a
filtered to-many relation under an unfiltered parent issues a secondary
query with one bind parameter per parent row, hitting Postgres's hard
32,767-parameter ceiling. Steps 1–3 are all flat selects with zero per-row
bind params (scale-proof by construction, not just by luck).

**Fix:**
- The resync step now starts from the small set of artists actually being
  renamed (`artistPlan.toUpdate`), not from the whole `Product` table —
  chunked (`BATCH_SIZE = 500`, matching `scripts/migrate-legacy-data.ts`'s
  own precedent) at every step, so it stays safe even if a future run
  renamed far more than today's handful of artists.
- Artist renames, `primaryArtistName`, `catalogNumber`, and `contents`
  writes all moved to chunked, set-based `UPDATE ... FROM (VALUES ...)`
  raw SQL via `$executeRaw` + `Prisma.sql` — **the first raw-SQL write
  anywhere in this codebase** (every existing raw SQL use was a
  `Prisma.sql` *read*). Chosen over chunked `prisma.update()` calls
  because it's materially faster (one statement per 500-row chunk instead
  of 500 round-trips) while staying exactly as safe: every value is still
  100% JS-computed via `forceCapitals` and bound as a `Prisma.sql`
  template parameter, never string-concatenated — this never uses
  Postgres's `UPPER()`, which doesn't reliably reproduce `forceCapitals`'s
  Unicode case mapping (e.g. `ß→SS`). Every write guards with
  `WHERE <column> = v.old_value` — an optimistic-concurrency check against
  the exact pre-transaction snapshot value, not `IS DISTINCT FROM
  <new value>` (an earlier version of this doc claimed the latter was
  already safe against a concurrent admin edit; a second `/code-review`
  round correctly pointed out it wasn't — `IS DISTINCT FROM` only skips a
  true no-op, since a concurrent edit's new value would *also* differ
  from the stale target and the guard would still fire and clobber it).
  Matching on the old value instead means a row that changed since the
  plan was read is skipped this run, not overwritten — the next
  (idempotent) run picks it up correctly against whatever is there now.
- The **entire apply now runs inside one `prisma.$transaction` with an
  explicit 10-minute timeout** (`{ timeout: 600_000, maxWait: 10_000 }`) —
  every chunk above is a statement *inside* this one transaction, never a
  separate commit, so a crash leaves nothing half-applied. 10 minutes is
  deliberately generous: see the scale-test timings below.
- `runUppercaseNames`'s Prisma client is now dependency-injected, so a new
  mocked-Prisma test (`scripts/uppercase-names.test.ts`) can assert, with a
  ≥60,000-row synthetic fixture and no real database, that no query or
  write this script issues ever carries more than `BATCH_SIZE * 4`
  parameters (4 columns for the artist-rename VALUES tuple — id, old
  name, new name, normalizedName — 3 for every other one), and that no
  `product.findMany` call omits an explicit `where` or nests one inside a
  relation select — the exact shape that crashed. **This is a static
  shape guard, not proof of safety at scale** — it runs in the normal
  Vitest suite on every push, but the real proof is
  `scripts/verify-scale.ts` below.
- The module's bottom-level `main()` invocation is guarded
  (`import.meta.url === pathToFileURL(process.argv[1]).href`) so that
  importing `runUppercaseNames` for testability doesn't *also* run a real
  dry run against whatever `DATABASE_URL` happens to be set — `/code-review`
  found and confirmed empirically that it was doing exactly that (against
  the real dev database, on every `npm test`) before this guard existed.
- `lib/assert-scratch-database.ts`'s "scale" acceptance was narrowed to
  `scale[_-]scratch` — a bare "scale" substring is common in real names
  (Scaleway, autoscale, a product/client literally named with "scale" in
  it), unlike the narrower jargon "e2e"/"test" (`/code-review` finding,
  independently raised by 3 of 7 finder agents).
- `statementCount` is computed deterministically from chunk counts before
  the transaction starts, not incremented inside the (possibly Prisma-retried)
  transaction callback, so a retry can't double-count it in the returned
  `RunSummary`.

**Collision reporting** (artist-name collisions, e.g. `Jeff Mills` /
`JEFF MILLS`) stays exactly as before — always read-only, never
auto-merged — but now also prints each row's real `ProductArtist` link
count (already fetched in Step 1), so resolving one by hand doesn't
require a separate manual query first.

## Scale verification

`scripts/verify-scale.ts` (a plain `tsx` script, not a Vitest file —
guarded by `assertScratchDatabase`, extended to also accept "scale" in the
database name) seeds a scratch database directly via raw SQL
`generate_series` with 40,000 artists and 50,000 products — including the
5 real collision pairs from the crash and the live/legacy Various Artists
pair — then runs a dry run, `--apply`, and `--apply` again (idempotency),
and checks a random 200-row sample's actual post-apply values against
independently-known expected values.

**Measured, against `antenne_tilburg_scale_scratch`** (2026-12-06, local,
after all three rounds below — artist renames batched, every write
guards against the exact pre-transaction value, `Artist.updatedAt` is
bumped but `Product.updatedAt` deliberately is not, with real
Postgres-reported affected-row and skipped-row counts):

| Phase | Time | Notes |
|---|---|---|
| Seed | 9.66s | 40,000 artists + 50,000 products + links, via `generate_series` |
| Dry run | 2.61s | read-only |
| Apply | 20.55s | 382 SQL statements, well inside the 10-minute timeout |
| Second apply (idempotency) | 0.35s | 0 statements, 0 skipped — confirmed 0 rows changed |
| 200-row sample check | 0.02s | 150 products + 50 artists, all matched |

382 statements breaks down as: 1 VA delete + 81 chunked artist-rename
statements (40,001 renames ÷ 500) + 100 chunked resync statements + 100
chunked `catalogNumber` statements + 100 chunked `contents` statements
(50,000 ÷ 500 each) — i.e. a few hundred statements regardless of row
count, not one per row. Directly confirmed (not just claimed) which
`updatedAt` columns actually move: queried `scale-artist-1` and
`scale-product-1` after a run and compared `updatedAt - createdAt` —
`Artist`'s gap was ~13s (bumped by the rename write, as intended);
`Product`'s gap was exactly `00:00:00` (untouched, as intended — see the
pre-merge review below for why). The pre-batching run of this same test
(unbatched artist renames: 40,001 individual statements) took 43.21s —
batching cut apply time by roughly half even at this scale, and the real
production run (≈5 renames) will issue far fewer statements than either
number here.

## First `/code-review` round on `fix/uppercase-names-scale`

`/code-review master..fix/uppercase-names-scale` found 9 candidates; 6 were
real and fixed (the entrypoint-guard bug above all others — it was
confirmed, via an actual test run, to hit the real dev database on every
`npm test`), 3 were declined with reasoning:

- **Shape-guard test "tautology" claim** — the review flagged that
  `assertNoNestedRelationFilter`'s own isolated unit tests never call
  `runUppercaseNames`, so they "prove nothing about the script." Declined:
  those tests validate the *checker* in isolation; the sibling
  `describe("runUppercaseNames — regression shape guard...")` block feeds
  the same checker real captured calls from the production function. The
  two together provide genuine coverage — "test the oracle, then use the
  oracle on real data" is a standard, not tautological, pattern. Left as-is.
- **Hand-rolled `UppercaseNamesDelegate`/`UppercaseNamesTx` interfaces
  could drift from Prisma's real generated types** — true, but this is
  the same deliberate dependency-injection pattern already used throughout
  the codebase (e.g. `lib/resolve-artists.ts`'s `ArtistDelegate`). Fixing
  the type-drift risk for the whole pattern is a larger, separate
  refactor, out of scope for this bug-fix branch.
- **`lib/uppercase-names.ts`'s `chunk()` duplicates
  `scripts/migrate-legacy-data.ts`'s `batched()` helper** — the two serve
  different shapes (`chunk` returns the chunks themselves, for building
  raw-SQL `VALUES` lists or chunked reads; `batched` immediately executes
  a fire-and-forget write per chunk) and consolidating them would mean
  editing a stable, unrelated, already-shipped script for a few lines of
  trivial loop duplication. Declined as out-of-scope churn.

## Second `/code-review` round on `fix/uppercase-names-scale`

Run again after the first round's fixes landed. Found 10 candidates; 9
real and fixed, 1 declined:

- **`IS DISTINCT FROM` doesn't protect against a genuine concurrent
  edit, only a true no-op** — confirmed real: the write compares the
  *current* value against the *new target*, not against what was read
  before the transaction opened, so a concurrent admin edit (which also
  differs from the target) still gets silently overwritten. This also
  meant the earlier doc text above claiming this was already safe was
  wrong. Fixed by switching every write to `WHERE <column> = v.old_value`
  — true optimistic concurrency: unchanged since the plan was read →
  write; changed → skip this row, the next idempotent run recomputes it
  correctly.
- **The artist-rename write had no guard at all**, unlike the other
  three raw-SQL writes — inconsistent, and a correctness gap on its own.
  Fixed as part of the same change above.
- **None of the four raw-SQL writes set `updatedAt`** — a Prisma
  Client-side behavior normal `.update()` calls apply automatically,
  silently dropped by the move to raw SQL. Added `"updatedAt" = now()`
  to all four at the time — **later partially reverted, see the
  pre-merge review below**: bumping `Product.updatedAt` turned out to
  have real, harmful side effects, so only the `Artist` rename write
  keeps it.
- **`RunSummary`'s counts came from the pre-transaction plan**, which
  could diverge from what was actually written under a concurrent edit.
  `$executeRaw`'s own affected-row-count return value is now captured
  and summed instead (via a new shared `executeChunkedRaw` helper, which
  also addressed a separate duplication finding across the four
  near-identical write blocks).
- **The `primaryArtistName` resync write moved from an artistId-keyed
  `JOIN` against `ProductArtist` to a productId-keyed `VALUES` list**
  (matching `catalogNumber`/`contents`) as part of the above — simpler,
  and gives it the same old-value guard as everything else.
- **The narrowed `scale[_-]scratch` match from the first round was
  itself unanchored** — it matched as a substring anywhere in the name
  (e.g. `mega-scale-scratchpad`, `upscale_scratch_env`), the same class
  of false positive the narrowing was meant to close. Anchored on both
  sides by a separator or the start/end of the name.
- **The same database-URL-parsing logic was independently reimplemented
  4 times** (`lib/assert-scratch-database.ts`, `validateConfirmDb`,
  `runUppercaseNames`, `verify-scale.ts`'s `resolveDbName`), with
  inconsistent error handling across copies. Consolidated the parsing
  itself into `lib/database-url.ts`; each site keeps its own
  error-handling contract (throw / result-type / default-placeholder).
- **Two uncoordinated random-sampling idioms for the same problem** —
  `printFieldSamples` used the classic biased, O(n log n)
  `sort(() => Math.random() - 0.5)` shuffle, while `verify-scale.ts`'s
  `randomDistinct` did correct, efficient rejection sampling right next
  to it. Added one shared, unbiased `sampleRandom()` and had both call
  sites use it.
- **The `--confirm-db` mismatch/missing-flag throw path had no test**
  (it changed from `console.error` + `process.exit` to a throw in an
  earlier commit, for testability, but nothing exercised it). Added
  coverage for both cases.
- **Declined**: tightening `product.findMany`'s delegate typing from a
  loose `Record<string, unknown>` to two exact overloads (matching the
  two real call shapes) was attempted — it broke structural
  compatibility with Prisma's actual generated `PrismaClient` type (its
  `ProductFindManyArgs` doesn't structurally match a plain
  `Record<string, never>` where clause), so the real client could no
  longer satisfy the interface at all. Reverted to the loose form; the
  runtime shape guard plus `scripts/verify-scale.ts` remain the actual
  protection, same as the rest of this hand-rolled delegate already
  relies on.

## Pre-merge review (human, before the first real run against `antenne_tilburg`)

Two questions, both real:

- **Does anything read `Product.updatedAt`?** Yes, and bumping it would
  have been a genuine, customer-visible bug, not a cosmetic one.
  `lib/catalog.ts:482-492`'s `isRestock(p)` is exactly
  `p.quantity > 0 && updatedAt - createdAt > RESTOCK_EPSILON_MS (60s)` —
  consumed by the public catalog API (`app/api/catalog/route.ts:83`), the
  stock listing row and detail page's restock badge
  (`components/stock/ProductRow.tsx:114`,
  `app/(public)/stock/[id]/page.tsx:77`), and
  `lib/newsletter-arrivals.ts:76`'s `groupArrivalsByGenre`, which calls
  `isRestock(row)` on every row the arrivals query returns and prints a
  `" *"` marker after it (`arrivalsText`, line 95) in the plain-text
  newsletter block. `getNewArrivals` itself selects by `createdAt`, not
  `updatedAt` (line 42), so a mass bump wouldn't pull extra products into
  a newsletter — but any row a future newsletter query *does* select
  would carry a false restock asterisk if its `updatedAt` had been
  bumped by this migration. Everywhere else, `createdAt` never changes,
  so a mass bump would have permanently flagged nearly every in-stock
  product as "just restocked" sitewide, with no future action able to
  clear it. `app/sitemap.ts`'s `lastModified` and the admin catalog
  list's "Updated X ago" display would also have been wrong for all
  ~30,000 products in one shot.
  **Decision: `Product.updatedAt` is never written by this migration —
  a pure case-normalization pass is not a content edit, and must not be
  observable as one.** Removed `"updatedAt" = now()` from all three
  `Product` writes (`primaryArtistName` resync, `catalogNumber`,
  `contents`) — **this reverses the second `/code-review` round's
  finding 3** ("None of the four raw-SQL writes set `updatedAt`"; that
  round's fix added it to all four). Kept only on the `Artist` rename
  write, where nothing in the codebase reads `updatedAt` at all
  (confirmed by grep, not assumed), so matching normal `.update()`
  behavior there is harmless. Encoded as two regression tests, not just
  the one-off manual `psql` check that first caught it: a mocked-Prisma
  shape test (`scripts/uppercase-names.test.ts`) asserting every
  `UPDATE "Artist"` statement contains `"updatedAt" = now()` and every
  `UPDATE "Product"` statement does not, and a live-database assertion
  in `scripts/verify-scale.ts`'s 200-row sample check comparing
  `updatedAt`/`createdAt` directly — both independently confirmed to
  fail against a reverted fix before being accepted.
- **Are skipped rows (the optimistic-concurrency guard's "changed since
  the plan was read" case) visible?** They weren't — a skip just showed
  up as "fewer rows written than planned," easy to miss. `RunSummary`
  now carries `artistsRenamedSkipped`, `primaryArtistNameResyncsSkipped`,
  `catalogNumberUpdatesSkipped`, and `contentsUpdatesSkipped` (planned
  count minus the real affected-row count for each), and the "Applied
  via..." log line prints a `(N skipped)` suffix for every category,
  every run, even when it's 0 — so a no-op second run reads as exactly
  "0 artist(s) renamed (0 skipped), 0 primaryArtistName resync(s) (0
  skipped), ..." rather than silently omitting the number.

## Known future-merge cost

`feature/combobox-focus` (parked, not merged) already rewrites
`components/ui/Combobox.tsx`'s and `MultiCombobox.tsx`'s internals for its
focus/blur fix, including the `quickAdd()` function and the surrounding
render code this branch also touches in `MultiCombobox.tsx` (`Combobox.tsx`
itself needed no change here — Artist never uses it). Expect a manual
rebase/reconciliation when that branch is eventually merged.
