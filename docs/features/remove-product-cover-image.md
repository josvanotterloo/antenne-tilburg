# Remove product cover image

**Status:** branch `chore/remove-product-cover-image` — in progress
(2026-12-02).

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
