// Shared between app/api/admin/products/route.ts (the source of this exact
// message, on a P2025 from the label/productType/supplier nested connect)
// and components/admin/ProductForm.tsx (which matches on it to detect a
// dangling remembered supplier — see docs/features/remember-supplier.md).
// A single constant, not a string literal in each place, so the two can't
// silently drift apart.
export const DANGLING_PRODUCT_REFERENCE_ERROR =
  "Selected label, genre, product type, or supplier no longer exists";
