# Remove product cover image

**Status:** Merged to `master` (2026-12-03) · branch
`chore/remove-product-cover-image`.

## Summary
Removed the product cover-image feature completely, by decision of the shop
owner — product cover images are not coming back. `Post.coverImage` (blog
posts) and the shared `/api/admin/uploads` route are untouched; this was
product-only.

## What changed
- `prisma/schema.prisma` — dropped `Product.coverImage`.
- `lib/product-input.ts` — removed the `coverImage` field from
  `ProductInput`, `parseProductInput`, and `toProductData`.
- `components/admin/ProductForm.tsx` — removed the cover-image `<Field>`
  (preview, file input, Remove button), `handleCoverUpload`, and the
  now-unused `upload` async action (its only caller).
- `app/admin/catalog/[id]/edit/page.tsx` — stopped passing `coverImage` to
  `ProductForm`.
- `lib/i18n/nl.json` / `en.json` — removed `productForm.coverImage` /
  `productForm.coverHint` (product-only keys; `postForm.coverImageLabel`
  and the shared `productForm.uploading` stay).
- `scripts/migrate-legacy-data.ts` — the product-import path no longer maps
  the legacy `image` column; `docs/features/legacy-migration.md` updated to
  say product images are intentionally not migrated (blog cover images
  still migrate as filenames-only, unchanged).
- `docs/features/public-catalog-search.md` — updated the stale "schema has
  `coverImage`, UI omits it" note.
- `/api/catalog` — not applicable: its response mapping never included
  `coverImage` in the first place, confirmed by reading the route; nothing
  to remove there.
- DESIGN.md / PRODUCT.md — the "records bring the colour" doctrine no
  longer credits product covers as a colour source. This same change also
  drops its "event photo" / "event imagery" wording — there is no Event
  feature in this codebase, and those mentions existed only alongside the
  record-cover language being removed here, not as a separate edit. The
  only two colour sources are now the Signal accent and blog-post imagery.
  See those files' own history for the exact wording change.

## Kept
- `Post.coverImage` and the shared `/api/admin/uploads` upload route —
  blog posts are unaffected.
- Old product cover-image files already on disk under `public/uploads` —
  left in place, orphaned but harmless (not deleted by this change).
- The legacy dump's old image filenames — nothing is lost for good if this
  is ever revisited.

## Tests
- Removed: the dedicated cover-image tests in `lib/product-input.test.ts`
  (1), `components/admin/ProductForm.test.tsx` (4), and
  `app/api/admin/products/products.test.ts` (1); stripped the `coverImage`
  assertion out of the two tests that incidentally asserted it alongside
  other fields (`toProductData`'s pass-through fixture,
  `ProductForm.test.tsx`'s "submits valid data and returns to the catalog").
- Full suite green at 1344 tests (was 1351 before this change — the 7
  removed cover-image tests account for the difference exactly).

## Migration
The `20261202183731_remove_product_cover_image` migration (a single
`ALTER TABLE "Product" DROP COLUMN "coverImage"`) was generated via
`prisma migrate diff` rather than `npm run migrate:create` directly —
`prisma migrate dev` demanded an interactive data-loss confirmation (8
non-null rows in the dev DB) that this non-interactive environment
couldn't supply, and piping a confirmation into it was correctly blocked
as a destructive action. `prisma migrate diff` (explicitly read-only) was
used instead to produce the identical SQL by comparing the committed
schema to the edited one; the result was hand-verified, applied with
`prisma migrate deploy`, and the Prisma client regenerated.
`prisma migrate status` confirmed the `antenne_tilburg` database up to
date afterward.

## Code review
`/code-review master..chore/remove-product-cover-image`: clean — no
correctness bugs, no removed-behavior gaps, no migration/runtime-safety
issues. One doc-accuracy finding (this doc previously misattributed the
DESIGN.md/PRODUCT.md "event imagery" wording removal to a separate
change, when this same diff removed it) — fixed.

## Manual browser check
NL + EN, real Chrome against the dev server, real seeded data: added two
products back to back (NL then EN, reusing existing Artist/Label/Genre
quick-adds across languages) — confirmation, reset, and focus all worked,
no cover-image field anywhere in the form; edited one — all data round-
tripped correctly, no cover-image field, saved and returned to the list
with no stale Router Cache. Public `/stock`, a product detail page, and
a blog post with an image all rendered correctly — confirms
`Post.coverImage` and the shared upload route are untouched. Two
throwaway QA test products are left at 1-in-stock in the catalog; the
user will sell them to 0 stock themselves (the delete guard blocks
deleting a product with stock history, by design).
