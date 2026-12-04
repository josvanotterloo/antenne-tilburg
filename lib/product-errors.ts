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
