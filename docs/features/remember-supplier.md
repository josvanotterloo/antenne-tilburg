# Remember the supplier between adds on Add Product (round-2 spec, Change 3/3)

**Status:** branch `feature/remember-supplier` — built, awaiting
`/code-review` (2026-12-04).

Adding several products from the same supplier in a row is common — Add
Product is the admin landing page and the form already stays mounted
across saves (see `docs/features/admin-add-product-landing.md`) — so
re-picking the same Supplier every time is pure friction. This remembers
the last-used supplier **per browser**, in create mode only.

## What changed
- **New `lib/supplier-memory.ts`** — `readRememberedSupplier()` /
  `writeRememberedSupplier()`, wrapping `localStorage` under the key
  `antenne-tilburg:remembered-supplier`. Every access is in a `try/catch`
  (private mode, quota, disabled storage — a failure means "nothing
  remembered," never a thrown or user-visible error). The stored value is
  treated as untrusted input: parsed defensively and validated field-by-
  field (`id` a non-empty string, `name` a string) rather than trusted as
  a `ComboboxOption` outright.
- **`lib/product-errors.ts`** — two constants, not one: `DANGLING_SUPPLIER_REFERENCE_ERROR`
  (supplier-only, from its own pre-check — see below) and
  `DANGLING_PRODUCT_REFERENCE_ERROR` (label/product-type, unchanged
  mechanism). `ProductForm.tsx` matches on the supplier-only one, so it
  never has to guess whether a dangling-reference failure was actually
  about the supplier.
- **`app/api/admin/products/route.ts`** — `supplierId`, when present, now
  gets its own existence pre-check before the transaction, mirroring the
  existing artist/genre pre-checks, returning
  `DANGLING_SUPPLIER_REFERENCE_ERROR` on its own instead of falling into
  the generic label/product-type P2025 catch-all. Without this, a
  dangling label or product type was indistinguishable from a dangling
  supplier from the client's side — see "Fixed during `/code-review`"
  below.
- **`components/admin/ProductForm.tsx`** (create mode only):
  - A mount effect (`!product`, skipped entirely in edit mode) reads the
    remembered supplier and pre-fills the field — in a `useEffect`, not
    during render, so server and client render the same HTML on first
    paint (no hydration mismatch), the same pattern
    `components/admin/AutoPrintToggle.tsx` already uses for its own
    per-browser preference.
  - The remembered supplier wins over a label's own default-supplier
    prefill "for free" — that prefill's existing guard (only fire "if the
    admin hasn't already picked a supplier") already treats a
    memory-prefilled value the same as a manual one.
  - `resetToDefaults()` (called after every successful create-mode save)
    re-applies the remembered supplier instead of blanking it back to
    `null` — otherwise the field would only ever show the remembered
    value once, on the very first mount, and go empty again after every
    save for the rest of the session. See "Fixed during `/code-review`".
  - On a successful save, the supplier actually submitted is remembered —
    but only when one was selected; saving with no supplier leaves a
    previously remembered value untouched.
  - If the save fails with exactly `DANGLING_SUPPLIER_REFERENCE_ERROR`
    *and* the currently selected supplier is still exactly the remembered
    one, the stored value is cleared. The live field is only touched if it
    still shows that exact supplier at the moment the response arrives —
    if the admin already picked a different one while the request was in
    flight, their newer choice is left alone rather than clobbered by a
    stale result (tracked via a ref kept in sync with the `supplier`
    state, read inside the async catch instead of the stale closure
    value). When it does apply: the now-empty Supplier combobox shows a
    short, calm `role="status"` notice next to it (neutral styling, not
    the error style) — the admin never chose that supplier themselves, so
    this is deliberately not the generic error banner. The notice's text
    never claims the supplier specifically was deleted (even though the
    message is unambiguous now, the notice's own wording stays general),
    and disappears as soon as a supplier is picked, or after a successful
    save. Every other entered field is left exactly as typed. Any other
    failure — a manually picked supplier that happens to be dangling, or
    the shared `DANGLING_PRODUCT_REFERENCE_ERROR` from an unrelated
    dangling label/product type while the remembered supplier is still
    selected — falls through to the existing, unchanged generic error
    banner instead.
    **No programmatic focus move.** An earlier version of this fix also
    moved focus to the cleared field, but the `Combobox`/`MultiCombobox`
    dropdown opened its full list on focus with no way to close on blur —
    so that focus call popped the supplier list open right on top of this
    very notice, hiding it. That dropdown behavior (opens on focus, never
    closes on blur) is a known, pre-existing issue in the shared
    components themselves, not something to patch around here — it's
    being fixed separately on `feature/combobox-focus` (parked after four
    review rounds each found a real bug in the fix; see
    `tasks/todo.md`). This branch keeps the notice readable by simply not
    moving focus, rather than depending on that unmerged work.

## Fixed during `/code-review`
Two real bugs were found in the first pass, both only reachable because
of how this feature's state carries across saves and in-flight requests —
not something manual testing or the original unit tests (which asserted
`localStorage` but never the rendered field) would likely have caught:
- **The headline feature didn't survive a second save.** `resetToDefaults()`
  set Supplier straight back to `null` after every successful create,
  and the mount effect that reads the remembered value only runs once
  (on mount) — so the field was only ever pre-filled on the very first
  load of the page, going empty again for every subsequent save in the
  same session. Fixed by having `resetToDefaults()` re-read and re-apply
  the remembered value itself.
- **An unrelated dangling label/product type could be misdiagnosed as a
  dangling supplier.** The server used one shared message for label,
  product type, *and* supplier P2025 failures, so "is the currently
  selected supplier still exactly the remembered one" was the only
  signal available — true in the common case (the supplier is pre-filled
  from memory on almost every create), so a dangling label or product
  type would wipe a perfectly valid remembered supplier and show the
  misleading "supplier unavailable" notice instead of the real error.
  Fixed at the source: `supplierId` now gets its own pre-check and its
  own distinct error message, so the client is told precisely, not left
  to infer.
- A third, narrower issue was fixed alongside the second: a `supplierRef`
  now guards against clobbering a supplier the admin picked while the
  previous (now-failing) request was still in flight.

A second `/code-review` pass (independently confirming the same findings
plus some cleanup items) led to:
- The supplier existence check moved out of the route and into
  `lib/resolve-supplier.ts`, mirroring the sibling
  `resolve-artists.ts`/`resolve-genres.ts` convention — a named, directly
  unit-tested helper instead of inline route logic.
- A dead `?? defaults.supplier` fallback in `resetToDefaults()` removed
  (`defaults.supplier` is always `null` and `readRememberedSupplier()`
  never returns `undefined`, so the `??` could never trigger).
- The dangling-supplier catch handler flattened from three nested `if`s
  to sequential early-throws, making the one condition that actually
  matters (ends in acting, not rethrowing) readable in a single pass.

**Known, accepted limitation — not fixed:** the supplier pre-check and
the later transaction's nested `connect` aren't atomic, so a supplier
deleted in that narrow gap still produces the generic
`DANGLING_PRODUCT_REFERENCE_ERROR` instead of the supplier-specific one
for that one save attempt. The next save attempt — the admin just clicking
Save again — runs a fresh pre-check and self-corrects immediately, since
the supplier is genuinely gone by then — this isn't a
persistent failure loop, just a one-shot wrong message on an already rare
race (two admins acting on the same supplier within the same request's
lifetime). The alternative — deriving the dangling field from Prisma's
own P2025 error metadata instead of a separate pre-check — would close
the race, but couples this route to Prisma's internal, not-strongly-typed
error-message format (a `meta.cause` string, not a stable field) — a
related flavor of fragility to the one `clean-migration.ts` exists to
guard against (Prisma auto-generating destructive migration SQL for this
repo's hand-written search infra; see `tasks/lessons.md`
2026-07-08/07-17/07-29b): trusting an internal Prisma behavior that isn't
part of its stable, documented contract. The deterministic pre-check — the same pattern
already used for artist and genre, which have an identical, long-standing,
never-flagged TOCTOU window of their own — was kept instead.

## Kept
- Edit mode ignores the remembered supplier completely — an existing
  product's own supplier (or lack of one) is never overridden by it, and
  editing never writes to the stored value.
- No schema change, no migration, nothing server-side — purely
  client-side, per-browser.

## Known limitation
The remembered value is a `{id, name}` snapshot taken at the moment of a
successful save. If that supplier is later renamed, the pre-filled field
shows the old name until the next successful save made with that
supplier refreshes the stored snapshot — the `id` itself is always
correct either way (so the submitted product always links to the right
supplier row); only the briefly-stale *displayed name* is affected.

## No Gherkin scenario (deliberately)
`features/admin-product.feature` and the other existing admin acceptance
scenarios (`docs/features/acceptance-tests.md`) are driven by
`@amiceli/vitest-cucumber` step definitions that call `POST
/api/admin/products` and `GET /api/catalog` directly — no browser
automation, no React rendering, no `localStorage`. This feature is 100%
client-side state with zero effect on either endpoint's request/response
shape, so there's no way to express "the remembered supplier pre-fills
the next Add Product form" as a meaningful scenario at that layer. The
component tests below are the correct and only meaningful coverage.

## i18n
One new key pair, `productForm.rememberedSupplierUnavailable`, in both
`lib/i18n/nl.json` and `en.json` — the dangling-supplier status notice's
text. Everything else is unchanged — same Supplier field, same combobox
labels, same (pre-existing) generic error text.

## Tests
- `lib/supplier-memory.test.ts` (new): valid round-trip; missing key,
  corrupt JSON, and every wrong-shape case (missing/non-string/empty
  `id`, missing/non-string `name`, an array, `null`, a bare string) all
  return `null`; `getItem`/`setItem`/`removeItem` throwing is caught,
  never re-thrown; writing `null` removes the stored key.
- `lib/resolve-supplier.test.ts` (new): resolves an existing supplier;
  returns `null` for a missing one.
- `app/api/admin/products/products.test.ts` (+3): the shared
  `DANGLING_PRODUCT_REFERENCE_ERROR` response body is exact for a
  label/product-type P2025; a missing `supplierId` returns the distinct
  `DANGLING_SUPPLIER_REFERENCE_ERROR` (400, and `product.create` is never
  reached); a resolvable `supplierId` still creates the product normally
  — all three imported from `lib/product-errors.ts`, not re-typed, so the
  route and the client constants can't silently drift apart.
- `components/admin/ProductForm.test.tsx` (+10, new `describe("remembered
  supplier")` block): pre-fill on mount in create mode; ignored entirely
  in edit mode; not overwritten by a label's default-supplier prefill;
  a successful save with a supplier selected remembers it **and shows it
  in the rendered field**; the field is pre-filled again immediately
  after a save, with no reload (the regression test for the
  `resetToDefaults()` fix); a successful save with no supplier selected
  leaves a previously remembered value unchanged; a dangling remembered
  supplier clears the field and shows the calm status notice (and no
  alert), keeps every other entered field, and the notice disappears
  once a supplier is picked; a dangling-reference failure that doesn't
  match the remembered supplier still shows the existing generic alert
  unchanged; a dangling-reference failure for the *label/product type*
  while the remembered supplier is still selected leaves the remembered
  supplier and the field untouched and shows the generic alert (the
  regression test for the misdiagnosis fix); a supplier picked while a
  save is still pending is never clobbered by that save's later,
  now-stale failure (the regression test for the `supplierRef` fix).
- Full suite: 1375 tests (+31 net over the 1344-test
  `chore/remove-product-cover-image` baseline). `tsc` + lint clean.
