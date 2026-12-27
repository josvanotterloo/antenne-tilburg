import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { NOT_FOUND, prismaErrorResponse } from "@/lib/prisma-error";
import {
  DANGLING_SUPPLIER_REFERENCE_ERROR,
  INACTIVE_SUPPLIER_REFERENCE_ERROR,
} from "@/lib/product-errors";
import { parseProductInput, toProductData } from "@/lib/product-input";
import { resolveProductArtists } from "@/lib/resolve-artists";
import { resolveGenres } from "@/lib/resolve-genres";
import { resolveSupplier } from "@/lib/resolve-supplier";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: RouteContext) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const { id } = await ctx.params;
  const product = await db.product.findUnique({
    where: { id },
    include: {
      label: true,
      productType: true,
      productArtists: { include: { artist: true }, orderBy: { position: "asc" } },
      productGenres: { include: { genre: true }, orderBy: { position: "asc" } },
    },
  });
  if (!product) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json(product);
}

export async function PATCH(req: Request, ctx: RouteContext) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const { id } = await ctx.params;
  const parsed = parseProductInput(await req.json().catch(() => null));
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  // Every selected artist must still exist, not just the primary one (see
  // the matching comment in ../route.ts's POST).
  const artists = await resolveProductArtists(db.artist, parsed.data);
  if (artists instanceof NextResponse) return artists;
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

  // Only check an inactive/dangling supplier when supplierId is actually
  // *changing* — an already-inactive supplier an existing product keeps
  // must stay unchanged (docs/features/supplier-active-status.md). A
  // supplier-less PATCH (parsed.data.supplierId null) skips this block
  // entirely, so no extra lookup happens on the vast majority of edits.
  if (parsed.data.supplierId) {
    const current = await db.product.findUnique({
      where: { id },
      select: { supplierId: true },
    });
    if (!current) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    if (current.supplierId !== parsed.data.supplierId) {
      const supplier = await resolveSupplier(db.supplier, parsed.data.supplierId);
      if (!supplier) {
        return NextResponse.json(
          { error: DANGLING_SUPPLIER_REFERENCE_ERROR },
          { status: 400 },
        );
      }
      if (!supplier.active) {
        return NextResponse.json(
          { error: INACTIVE_SUPPLIER_REFERENCE_ERROR },
          { status: 400 },
        );
      }
    }
  }

  try {
    const updated = await db.product.update({
      where: { id },
      data: toProductData(
        {
          ...parsed.data,
          artistIds: artists.map((a) => a.id),
          genreIds: genres.map((g) => g.id),
        },
        { primaryArtistName: artists[0].name, mode: "update" },
      ),
    });
    return NextResponse.json(updated);
  } catch (error) {
    // Product deleted concurrently, or a connected relation no longer exists
    // → P2025. Return 404 like GET/DELETE rather than an unhandled 500.
    const response = prismaErrorResponse(error, { P2025: NOT_FOUND });
    if (response) return response;
    throw error;
  }
}

export async function DELETE(_req: Request, ctx: RouteContext) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const { id } = await ctx.params;
  try {
    await db.product.delete({ where: { id } });
  } catch (error) {
    // P2025: "record not found" (e.g. already deleted by another admin).
    // P2003: restricted by StockTransaction/SupplyOrderLine FKs once a
    // product has any stock history (a sale, adjustment, receive, or the
    // opening-balance backfill) — surfaced as a clean guard, not an
    // unhandled 500.
    const response = prismaErrorResponse(error, {
      P2025: NOT_FOUND,
      P2003: { status: 409, body: { error: "Cannot delete a product with stock history" } },
    });
    if (response) return response;
    throw error;
  }
  return NextResponse.json({ ok: true });
}
