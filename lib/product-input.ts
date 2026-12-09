// Shared validation/normalization for product create + update. Pure and
// framework-free so it can be unit-tested and reused by POST and PATCH.

import { forceCapitals } from "@/lib/force-capitals";

export interface ProductInput {
  artistIds: string[];
  title: string;
  catalogNumber: string | null;
  labelId: string;
  genreIds: string[];
  productTypeId: string;
  supplierId: string | null;
  condition: "NEW" | "SECONDHAND";
  price: string;
  // undefined means "key not sent" — the admin form no longer collects
  // this, and an update must leave the existing value alone rather than
  // normalize an absent key to a writable null (see toProductData).
  description: string | null | undefined;
  // Various Artists / compilation flag. When true, artistIds is empty here —
  // the route resolves the real link server-side (see
  // lib/resolve-artists.ts's resolveVariousArtists) — and contents carries
  // the free-text list of who's actually on the release.
  isVariousArtists: boolean;
  contents: string | null;
  // Initial stock on create (spec-admin-stock-artist.md A1). Defaults to 1
  // when absent. Never flows into toProductData — Product.quantity only ever
  // changes through lib/stock.ts's applyStockTransaction, which the route
  // calls separately so the ledger and the quantity cache stay consistent.
  quantity: number;
}

export type ParseResult =
  | { ok: true; data: ProductInput }
  | { ok: false; error: string };

// Product.quantity is a Postgres 32-bit `Int`. Reject anything above its max
// here so an oversized value gets a clean 400 instead of a DB-level overflow
// error surfacing as a 500 from the create route.
const MAX_QUANTITY = 2147483647;

// Non-empty array of non-blank string ids, deduped preserving first-seen
// order (a client-side bug producing a repeated id isn't malicious input,
// just redundant — silently normalize rather than reject). Shared by
// artistIds and genreIds parsing.
function parseIdArray(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length === 0) return null;
  const ids: string[] = [];
  for (const item of v) {
    if (typeof item !== "string") return null;
    const trimmed = item.trim();
    if (!trimmed) return null;
    if (!ids.includes(trimmed)) ids.push(trimmed);
  }
  return ids;
}

export function parseProductInput(body: unknown): ParseResult {
  const b = (body ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

  const isVariousArtists = b.isVariousArtists === true;

  let artistIds: string[];
  if (isVariousArtists) {
    // Resolved server-side to the shared "Various Artists" entity — see
    // resolveVariousArtists.
    artistIds = [];
  } else {
    const parsed = parseIdArray(b.artistIds);
    if (!parsed) {
      return { ok: false, error: "At least one artist is required" };
    }
    artistIds = parsed;
  }

  const title = str(b.title);
  if (!title) return { ok: false, error: "Title is required" };

  const labelId = str(b.labelId);
  if (!labelId) return { ok: false, error: "Label is required" };

  const genreIds = parseIdArray(b.genreIds);
  if (!genreIds) return { ok: false, error: "At least one genre is required" };

  const productTypeId = str(b.productTypeId);
  if (!productTypeId) return { ok: false, error: "Product type is required" };

  if (b.condition !== "NEW" && b.condition !== "SECONDHAND") {
    return { ok: false, error: "Condition is invalid" };
  }

  // Price accepts a finite non-negative number, or a decimal string (digits with
  // an optional single fractional part). Rejects loose Number() coercions —
  // Infinity/1e309 (would store as Decimal "Infinity" → Prisma 500), hex, and
  // exponent strings.
  let price: number;
  if (typeof b.price === "number") {
    price = b.price;
  } else if (typeof b.price === "string" && /^\d+(\.\d+)?$/.test(b.price.trim())) {
    price = Number(b.price.trim());
  } else {
    return { ok: false, error: "Price must be a non-negative number" };
  }
  if (!Number.isFinite(price) || price < 0) {
    return { ok: false, error: "Price must be a non-negative number" };
  }

  let quantity: number;
  if (b.quantity === undefined) {
    quantity = 1;
  } else if (
    typeof b.quantity === "number" &&
    Number.isInteger(b.quantity) &&
    b.quantity >= 0 &&
    b.quantity <= MAX_QUANTITY
  ) {
    quantity = b.quantity;
  } else {
    return { ok: false, error: `Quantity must be a whole number between 0 and ${MAX_QUANTITY}` };
  }

  return {
    ok: true,
    data: {
      artistIds,
      title,
      catalogNumber: forceCapitals(str(b.catalogNumber)) || null,
      labelId,
      genreIds,
      productTypeId,
      supplierId: str(b.supplierId) || null,
      condition: b.condition,
      price: String(price),
      description: b.description === undefined ? undefined : str(b.description) || null,
      isVariousArtists,
      contents: isVariousArtists ? forceCapitals(str(b.contents)) || null : null,
      quantity,
    },
  };
}

// Maps validated input to the Prisma create/update `data` shape (single
// relations by connect; artists and genres as ordered nested joins-table
// writes). Shared by POST and PATCH so both stay in sync. `primaryArtistName`
// is resolved by the route handler (it needs a `db` lookup on artistIds[0],
// which by this point already exists — the admin form's Quick Add creates
// new artists immediately, before the product form ever submits) so this
// function stays pure. `mode` picks the create-vs-update nested-write shape:
// `deleteMany` is only valid inside an update (full-set replacement each
// save) — Prisma's create-nested-write type doesn't have it at all.
export function toProductData(
  data: ProductInput,
  { primaryArtistName, mode }: { primaryArtistName: string; mode: "create" | "update" },
) {
  return {
    title: data.title,
    catalogNumber: data.catalogNumber,
    condition: data.condition,
    price: data.price,
    // Omitted entirely when undefined (key absent from the request) so an
    // update leaves the existing value alone — see ProductInput.description.
    ...(data.description !== undefined ? { description: data.description } : {}),
    isVariousArtists: data.isVariousArtists,
    contents: data.contents,
    label: { connect: { id: data.labelId } },
    productType: { connect: { id: data.productTypeId } },
    ...(data.supplierId
      ? { supplier: { connect: { id: data.supplierId } } }
      : mode === "update"
        ? { supplier: { disconnect: true } }
        : {}),
    primaryArtistName,
    productArtists: {
      ...(mode === "update" ? { deleteMany: {} } : {}),
      create: data.artistIds.map((artistId, position) => ({ artistId, position })),
    },
    productGenres: {
      ...(mode === "update" ? { deleteMany: {} } : {}),
      create: data.genreIds.map((genreId, position) => ({ genreId, position })),
    },
  };
}
