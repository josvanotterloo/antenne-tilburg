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
- **New `lib/product-errors.ts`** — the `DANGLING_PRODUCT_REFERENCE_ERROR`
  constant, now the single source for the message
  `app/api/admin/products/route.ts` returns on a P2025 (label, product
  type, or supplier `connect` failure) and the exact string
  `ProductForm.tsx` matches on, so the two can't silently drift apart.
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
  - On a successful save, the supplier actually submitted is remembered —
    but only when one was selected; saving with no supplier leaves a
    previously remembered value untouched.
  - If the save fails with exactly `DANGLING_PRODUCT_REFERENCE_ERROR` *and*
    the currently selected supplier is still exactly the remembered one,
    the stored value and the field are cleared, focus moves to the
    now-empty Supplier field, and no error banner is shown — the admin
    never chose that supplier themselves, so there's nothing for them to
    read an error about, and the empty, focused field is itself the
    signal that something changed. Every other entered field is left
    exactly as typed. Any other failure (including this same message from
    an unrelated dangling label/product type, or a manually picked
    supplier that happens to be the one causing it) falls through to the
    existing, unchanged generic error banner.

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

## No new i18n keys
Nothing new is shown to the user — same Supplier field, same combobox
labels, same (pre-existing) error text. `lib/i18n/{nl,en}.json` are
untouched.

## Tests
- `lib/supplier-memory.test.ts` (new): valid round-trip; missing key,
  corrupt JSON, and every wrong-shape case (missing/non-string/empty
  `id`, missing/non-string `name`, an array, `null`, a bare string) all
  return `null`; `getItem`/`setItem`/`removeItem` throwing is caught,
  never re-thrown; writing `null` removes the stored key.
- `app/api/admin/products/products.test.ts` (+1): the route's P2025
  response body is *exactly* `DANGLING_PRODUCT_REFERENCE_ERROR` (imported
  from `lib/product-errors.ts`, not re-typed) — guards the route and the
  client constant against drifting apart.
- `components/admin/ProductForm.test.tsx` (+7, new `describe("remembered
  supplier")` block): pre-fill on mount in create mode; ignored entirely
  in edit mode; not overwritten by a label's default-supplier prefill;
  a successful save with a supplier selected remembers it; a successful
  save with no supplier selected leaves a previously remembered value
  unchanged; a dangling remembered supplier clears + focuses the field
  with no alert and keeps every other entered field; a dangling-reference
  failure that doesn't match the remembered supplier still shows the
  existing generic alert unchanged (regression guard).
- Full suite: 1368 tests (+24 net over the 1344-test
  `chore/remove-product-cover-image` baseline). `tsc` + lint clean.
