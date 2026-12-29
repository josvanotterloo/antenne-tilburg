// Shared between app/api/admin/products/route.ts (the source of these exact
// messages) and components/admin/ProductForm.tsx (which matches on the
// supplier-specific one to detect a dangling remembered supplier — see
// docs/features/remember-supplier.md). Single constants, not string literals
// in each place, so the two can't silently drift apart.
//
// Supplier gets its own pre-check and its own distinct message (mirroring
// the existing artist/genre pre-checks) specifically so the client can tell
// "the supplier is dangling" apart from "the label or product type is
// dangling" without guessing — the two used to share one message, which let
// an unrelated dangling label/product type be misdiagnosed as a dangling
// supplier (and the real cause silently discarded).
export const DANGLING_PRODUCT_REFERENCE_ERROR =
  "Selected label or product type no longer exists";
export const DANGLING_SUPPLIER_REFERENCE_ERROR = "Selected supplier no longer exists";
// Distinct from the dangling message above: the supplier exists but is
// marked inactive. Only raised when *newly assigning* a supplier (create,
// or an edit that changes supplierId) — a product that already has an
// inactive supplier keeps it unchanged. See
// docs/features/supplier-active-status.md.
export const INACTIVE_SUPPLIER_REFERENCE_ERROR = "Selected supplier is inactive";
// Different call site from the two above (POST /api/admin/suppliers'
// quick-add duplicate check, not a product's supplierId assignment): a
// case-insensitive name match already exists but that row is inactive.
// Static text, no name interpolated — same style as the constant above —
// so it stays usable as an exact-match constant. See
// docs/features/supplier-active-status.md.
export const INACTIVE_SUPPLIER_DUPLICATE_ERROR =
  "This supplier already exists but is inactive";
