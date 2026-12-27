// Shared by the product POST route: validates that a requested supplier id
// still exists (mirrors lib/resolve-artists.ts / lib/resolve-genres.ts's
// resolveArtists/resolveGenres — same reasoning, single-id instead of a
// batch since Product.supplierId is a single optional relation, not a
// many-to-many one). Only called when a supplierId was actually provided —
// callers skip it entirely for a supplier-less create.

export interface SupplierDelegate {
  findUnique(
    args: { where: { id: string } },
  ): Promise<{ id: string; name: string; active: boolean } | null>;
}

export function resolveSupplier(
  delegate: SupplierDelegate,
  supplierId: string,
): Promise<{ id: string; name: string; active: boolean } | null> {
  return delegate.findUnique({ where: { id: supplierId } });
}
