import { NextResponse } from "next/server";

import { requireAdmin, requireAdminUserId } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { withRequestContext } from "@/lib/log/context";
import { prismaErrorResponse } from "@/lib/prisma-error";
import {
  DANGLING_PRODUCT_REFERENCE_ERROR,
  DANGLING_SUPPLIER_REFERENCE_ERROR,
} from "@/lib/product-errors";
import { parseProductInput, toProductData } from "@/lib/product-input";
import {
  resolveArtists,
  resolveVariousArtists,
  VariousArtistsAmbiguousError,
} from "@/lib/resolve-artists";
import { resolveGenres } from "@/lib/resolve-genres";
import { resolveSupplier } from "@/lib/resolve-supplier";
import { applyStockTransaction } from "@/lib/stock";

// Tags a failure from applyStockTransaction so the outer catch can map it to
// a 400 instead of letting it fall through as an unhandled 500 — every other
// caller of applyStockTransaction (sell-one, plus-one, adjust) already maps
// result.error to a client response; this route's initial-stock write should
// too.
class StockWriteFailed extends Error {}

export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;

  const products = await db.product.findMany({
    orderBy: [{ primaryArtistName: "asc" }, { title: "asc" }],
    include: {
      label: true,
      productType: true,
      productArtists: { include: { artist: true }, orderBy: { position: "asc" } },
      productGenres: { include: { genre: true }, orderBy: { position: "asc" } },
    },
  });
  return NextResponse.json(products);
}

export async function POST(req: Request) {
  return withRequestContext(req, async () => {
    const adminCheck = await requireAdminUserId();
    if (adminCheck.denied) return adminCheck.denied;

    const parsed = parseProductInput(await req.json().catch(() => null));
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    // Every selected artist must still exist, not just the primary one — a
    // missing non-primary id would otherwise hit an unhandled ProductArtist FK
    // violation instead of this graceful 400. The admin form's Quick Add
    // creates a new artist immediately (before the product form ever
    // submits), same as label/genre/productType, so this is a genuine
    // deleted-out-from-under-you race, not the common case.
    //
    // Various Artists products skip that lookup entirely — the shared VA
    // entity is resolved (created on first use) server-side instead of
    // trusting client-supplied artistIds.
    let artists;
    try {
      artists = parsed.data.isVariousArtists
        ? [await resolveVariousArtists(db.artist)]
        : await resolveArtists(db.artist, parsed.data.artistIds);
    } catch (error) {
      // A real data problem (two Various Artists candidates — see
      // lib/resolve-artists.ts), not a client input error: still a loud
      // 500 (visible in monitoring), but with the actual message instead
      // of an opaque framework error, since there's a concrete next step
      // (run scripts/uppercase-names.ts's cleanup) an operator can act on.
      if (error instanceof VariousArtistsAmbiguousError) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      throw error;
    }
    if (!artists) {
      return NextResponse.json(
        { error: "Selected artist no longer exists" },
        { status: 400 },
      );
    }

    const genres = await resolveGenres(db.genre, parsed.data.genreIds);
    if (!genres) {
      return NextResponse.json(
        { error: "Selected genre no longer exists" },
        { status: 400 },
      );
    }

    // A dangling supplierId gets its own pre-check and its own distinct
    // message — unlike label/productType, whose nested-connect P2025 is
    // still handled generically below — specifically so the client (see
    // ProductForm.tsx's remembered-supplier handling) can tell "the
    // supplier is dangling" apart from any other dangling reference without
    // guessing from a shared message.
    if (parsed.data.supplierId) {
      const supplier = await resolveSupplier(db.supplier, parsed.data.supplierId);
      if (!supplier) {
        return NextResponse.json(
          { error: DANGLING_SUPPLIER_REFERENCE_ERROR },
          { status: 400 },
        );
      }
    }

    try {
      // Initial stock on create (spec-admin-stock-artist.md A1) — a product
      // with no transaction otherwise stays invisible (quantity 0) with no
      // indication to the operator why. Write it through the same ledger
      // engine every other stock change uses (lib/stock.ts), inside the same
      // transaction as the create, so quantity/inStock are never out of sync.
      const created = await db.$transaction(async (tx) => {
        const product = await tx.product.create({
          data: toProductData(
            {
              ...parsed.data,
              artistIds: artists.map((a) => a.id),
              genreIds: genres.map((g) => g.id),
            },
            { primaryArtistName: artists[0].name, mode: "create" },
          ),
        });
        if (parsed.data.quantity <= 0) return product;

        const result = await applyStockTransaction(tx, {
          productId: product.id,
          type: "IN",
          requestedQuantity: parsed.data.quantity,
          actorUserId: adminCheck.userId,
        });
        if (!result.ok) throw new StockWriteFailed(result.error);
        return { ...product, quantity: result.quantity, inStock: result.quantity > 0 };
      });
      return NextResponse.json(created, { status: 201 });
    } catch (error) {
      if (error instanceof StockWriteFailed) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      // A labelId/genreId/productTypeId that doesn't exist (e.g. deleted by
      // the other admin) makes the nested connect throw P2025 — a client
      // error, not a 500 leaking Prisma internals. 400 here, not the
      // default 404: it's a bad reference on *this* create, not a missing
      // product.
      const response = prismaErrorResponse(error, {
        P2025: {
          status: 400,
          body: { error: DANGLING_PRODUCT_REFERENCE_ERROR },
        },
      });
      if (response) return response;
      throw error;
    }
  });
}
