# Supplier active status

Suppliers can be marked Actief/Niet actief (active/inactive), so a supplier
the shop no longer orders from can be hidden from new assignments without
losing its history or breaking any existing product/label link.

## Schema + migration
```prisma
model Supplier {
  ...
  active Boolean @default(true)
}
```
One additive migration, `add_supplier_active`:
```sql
ALTER TABLE "Supplier" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;
```
No backfill needed — the `DEFAULT true` retroactively sets every existing
row to active in the same statement. Legacy import
(`scripts/migrate-legacy-data.ts`) never sets `active` on its Supplier
upserts, so imported suppliers get the schema default (active) too; same for
`prisma/seed.ts`, which doesn't seed any Supplier rows at all. No index: the
supplier table is small (a handful of rows) and `active` has low
selectivity, so a sequential scan is fine — matches the "no scale run
needed" call for every supplier query in this feature.

Applied so far only to the scratch databases (`antenne_tilburg_e2e_scratch`,
`antenne_tilburg_scale_scratch`) — see `docs/go-live-checklist.md` for the
production step.

## Behavior
- **Suppliers list** (`/admin/catalog/suppliers`): defaults to active-only,
  reusing the catalog's "in stock only" filter pattern
  (`app/admin/catalog/page.tsx`) — a `?active=` query param (default true,
  written into the URL only when turned off), an `adminHref()`-style link
  builder, and the same pressed/unpressed toggle `<Link>` styling. A new
  `?q=` name search box was added alongside it (the list had none before).
  A status column shows Actief/Niet actief and toggles on click — reuses
  the click-to-toggle-without-confirm pattern from
  `components/admin/NoticeActions.tsx`, as a new small
  `components/admin/SupplierStatusToggle.tsx` (re-sends the supplier via
  PATCH with the flag flipped; `common.delete` stays a separate action).
- **Supplier form** (create/edit): an Actief checkbox, checked by default
  for a new supplier. Unlike `contact` (which the form never sends),
  `active` is always sent explicitly on every save.
- **`GET /api/admin/suppliers`**: an opt-in `?activeOnly=1` filters to
  `active: true`. The route's own default stays unfiltered — every other
  caller (the delete-count check, etc.) is unaffected.
- **Add-product picker** (`components/admin/ProductForm.tsx`) and the
  **Label form's supplier picker** (`components/admin/ReferenceSection.tsx`)
  both pass `?activeOnly=1` on search. `components/ui/Combobox.tsx` gained
  a generic `extraParams` prop for this (merged into the search query
  alongside `q`, stringified for the effect's dependency check so a fresh
  object literal each render doesn't retrigger the debounce).
- **Already-linked inactive suppliers are never affected**: a product or
  label that already points to an inactive supplier keeps showing its name
  and keeps the link on save — neither picker ever re-fetches the
  *selected* value through the (now active-only) search endpoint, only
  through the item's own data (`product.supplier` /
  `ReferenceItem.supplierId`/`supplierName`). Proven with route-level tests
  in both `app/api/admin/products/products.test.ts` and
  `components/admin/ReferenceSection.test.tsx`.
- **`POST`/`PATCH /api/admin/products`**: reject *newly assigning* an
  inactive supplier (`INACTIVE_SUPPLIER_REFERENCE_ERROR`, 400) — on create,
  every supplierId is a new assignment; on update, only when `supplierId`
  is actually changing. An unchanged (already inactive) `supplierId` on a
  PATCH is never even resolved/checked. As a side effect of adding this,
  the PATCH route now also 400s with the existing
  `DANGLING_SUPPLIER_REFERENCE_ERROR` when *changing* to a supplier id that
  no longer exists — previously ungaurded there (POST already had this
  check; PATCH had none).
- **`parseSupplierInput`**: `active` follows the same absent-key-means-
  unchanged rule as `contact` — a PATCH that omits the key never defaults
  it to `true` or `false`. A present-but-non-boolean value 400s.

## Quick-add (add-product form only)

The Supplier field in `components/admin/ProductForm.tsx` works the same way
as Artiesten/Label/Genres/Product Type: typing a name with no exact match
offers "+ <name> toevoegen" (click or Enter-to-create, via the existing
`decideEnterMatch`/`Combobox` quick-add path — `allowCreate` is no longer
forced to `false` for this field). The two Supplier pickers on the Labels
admin page (`components/admin/ReferenceSection.tsx`, assigning a supplier to
a label) are deliberately unchanged and still carry `allowCreate={false}` —
out of scope for this change.

`POST /api/admin/suppliers` now does a case-insensitive duplicate check
before creating:
- No existing supplier matches (case-insensitively, after collapsing
  internal whitespace) → created as `active: true`, same as before.
- An **active** supplier already matches → `409`, `"<name>" already exists`
  (same message shape as Label/Artist/Genre/Product Type; this is now
  case-insensitive where it previously only caught an exact-casing
  collision via the DB's `name @unique`).
- An **inactive** supplier already matches → `409` with the distinct
  `INACTIVE_SUPPLIER_DUPLICATE_ERROR` (`lib/product-errors.ts`) message.
  Deliberately **not** auto-reactivated — the UI just shows this via
  `Combobox`'s existing generic error line; an admin who wants it back
  reactivates it themselves on `/admin/catalog/suppliers`
  (`SupplierStatusToggle`).

**No `normalizedName` column was added.** Unlike Artist/Label/Genre/Product
Type, the duplicate check here is a single `db.supplier.findFirst({ where:
{ name: { equals: name, mode: "insensitive" } } })` — no persisted
normalization column, no migration, no backfill. Verified empirically
against a real database (`antenne_tilburg_e2e_scratch`) that Prisma's
`equals` + `mode: "insensitive"` on PostgreSQL is a genuine case-insensitive
equality comparison, not `ILIKE` pattern matching — a literal `%` or `_` in
a supplier name does not act as a wildcard (e.g. a lookup for `"A_B"` never
matches a row named `"AXB"`). The DB's `name @unique` (case-sensitive)
stays as the backstop for the identical-casing race between two concurrent
quick-adds; a race between two *different-casing* quick-adds of the same
normalized name is the same narrow, accepted TOCTOU window the four
reference entities already live with (see `lib/reference-dedupe.ts`'s own
header comment) — not a new risk introduced here.

API error messages in this codebase (this one included) are English-only
regardless of the admin's `locale` setting — `tasks/todo.md` has a backlog
item to localize them; not done as part of this change.

## Deliberate interface change
Flagged per this repo's Test Contract: `PATCH /api/admin/products/[id]`
previously had no dangling-supplier check at all (only `POST` did). Adding
the inactive-assignment check (which requires resolving the newly-assigned
supplier row) surfaces that same resolution's "not found" case too, so
PATCH now also returns `DANGLING_SUPPLIER_REFERENCE_ERROR` for a changed,
non-existent `supplierId` — new coverage, not a narrowed one.
