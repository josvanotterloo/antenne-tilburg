# Admin landing page: Add Product (round-2 spec, Change 1 of 3)

**Status:** Merged to `master` (2026-12-02) · branch
`feature/admin-add-product-landing`

Adding a product is almost always the first thing an admin does after
signing in, so `/admin/catalog/new` is now the landing page instead of the
catalog list — and saving a new product keeps the admin there instead of
sending them back to the list.

## What changed
- **`app/admin/page.tsx`** — `/admin` now redirects to `/admin/catalog/new`
  (was `/admin/catalog`). The login page's `router.push("/admin")` is
  unchanged — it still routes through this single switch, so no second
  redirect definition existed to update.
- **`components/admin/ProductForm.tsx`** (create mode only — editing an
  existing product is unchanged, still PATCH + redirect to the list):
  - On a successful `POST`, the form no longer navigates away. It shows a
    confirmation (`role="status"`, artist — title, with an Edit link to
    `/admin/catalog/{id}/edit`) and resets every field back to its create
    defaults (`createDefaults()`).
  - Focus returns to the Artists field after the reset
    (`document.getElementById(ARTISTS_FIELD_ID)`).
  - A new `defaultProductType` prop prefills (and resets back to) the "12""
    product type — both the form's initial state and its post-save reset
    pull from the same `createDefaults()` source, so the two can't drift.
  - A stale confirmation or a stale cover-image-upload error from an earlier
    action is cleared at the start of every save, so a new outcome never
    renders next to a leftover one from a different action.
- **`app/admin/catalog/new/page.tsx`** — looks up the `12"` `ProductType` row
  by its fixed, seeded name (`DEFAULT_PRODUCT_TYPE_NAME`, same fixed-name
  convention as `resolveVariousArtists`'s "Various Artists" artist) and
  passes it to `ProductForm`. Falls back to unpicked (no crash) if that
  reference row is ever missing.

## Explicitly out of scope (changes 2/3 of the round)
Supplier field, cover image, label prefill — untouched.

## Tests & verification
- 1351 tests (+7 net over the 1344-before-this-feature `master` baseline).
- New: `app/admin/page.test.tsx` (redirect target), a new-product-page test
  for the `12"` default (found + missing-row fallback), and `ProductForm`
  create-mode cases: stays on the page, shows the confirmation + edit link,
  resets every field (incl. artist/genre chips, Various Artists toggle,
  product type), refocuses Artists, leaves entered data in place on a
  failed save with Save disabled only while pending, and doesn't show a
  stale confirmation/upload-error next to a fresh outcome.
- `/code-review master..feature/admin-add-product-landing`: 8 findings, all
  reviewed. Fixed: stale success/error banners not clearing between saves
  (2 findings, both real bugs reachable only because create mode no longer
  unmounts on save), the duplicated field-defaults list, the hardcoded
  `12"` literal, the `document.getElementById` / JSX `id` coupling, and the
  missing fallback-path test. Deliberately not done (scope/architecture,
  not bugs): logging/admin-visible notice for the missing-reference-row
  fallback (no precedent elsewhere in this codebase's reference lookups),
  and splitting `ProductForm` into separate create/edit components (real
  observation, but a bigger refactor than this change's scope).
- Manual browser check (NL + EN, real Chrome against the dev server, real
  seeded data): signed in → landed on `/admin/catalog/new`; added two
  products back to back (NL) and one more (EN) — confirmation, reset, and
  focus all worked each time, no `router.refresh()` needed (Catalog →
  Products showed all three immediately, no Router Cache staleness); edited
  one product — unchanged behavior, saved and returned to the list. The
  three QA test products were sold down to 0 stock afterward (the app's own
  delete guard blocks deleting a product with stock history, by design —
  left in place rather than bypassed with a raw DB delete).
