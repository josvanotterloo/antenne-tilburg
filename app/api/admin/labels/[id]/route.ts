import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { NOT_FOUND, prismaErrorResponse } from "@/lib/prisma-error";
import { parseLabelInput } from "@/lib/label-input";
import {
  normalizeReferenceName,
  findDuplicateByNormalizedName,
} from "@/lib/reference-dedupe";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: RouteContext) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await ctx.params;
  const rawBody = await req.json().catch(() => null);
  const parsed = parseLabelInput(rawBody);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  // Absent-key rule: the Label form no longer has a supplier field, so most
  // PATCH requests omit supplierId entirely now — that must leave the
  // existing value unchanged, not clear it. parseLabelInput normalizes a
  // missing key the same as a blank one (both become null, which is the
  // behavior POST/create wants), so the key's presence has to be checked on
  // the raw body before that normalization, not on parsed.data itself.
  const hasSupplierId =
    rawBody !== null && typeof rawBody === "object" && "supplierId" in rawBody;
  const normalizedName = normalizeReferenceName(parsed.data.name);
  // A rename that doesn't actually change the normalized name (e.g. editing
  // only the supplier) must never be blocked by another label's legacy
  // near-duplicate — see the matching comment in lib/reference-crud.ts's
  // itemHandlers.PATCH.
  const current = await db.label.findUnique({ where: { id }, select: { normalizedName: true } });
  const nameUnchanged = current?.normalizedName === normalizedName;
  if (
    !nameUnchanged &&
    (await findDuplicateByNormalizedName(db.label, parsed.data.name, id))
  ) {
    return NextResponse.json(
      { error: `"${parsed.data.name}" already exists` },
      { status: 409 },
    );
  }
  try {
    const updated = await db.label.update({
      where: { id },
      data: {
        name: parsed.data.name,
        normalizedName,
        ...(hasSupplierId ? { supplierId: parsed.data.supplierId } : {}),
      },
      include: { supplier: true },
    });
    return NextResponse.json({
      id: updated.id,
      name: updated.name,
      supplierId: updated.supplier?.id ?? null,
      supplierName: updated.supplier?.name ?? null,
    });
  } catch (error) {
    // supplierId is written as a plain scalar FK (not a nested connect —
    // see prisma/schema.prisma's Label.supplierId), so a supplier deleted
    // out from under this write surfaces as P2003 (FK violation), not
    // P2025.
    const response = prismaErrorResponse(error, {
      P2002: { status: 409, body: { error: `"${parsed.data.name}" already exists` } },
      P2025: NOT_FOUND,
      P2003: { status: 400, body: { error: "Selected supplier no longer exists" } },
    });
    if (response) return response;
    throw error;
  }
}

export async function DELETE(_req: Request, ctx: RouteContext) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await ctx.params;
  const label = await db.label.findUnique({
    where: { id },
    include: { _count: { select: { products: true } } },
  });
  if (!label) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (label._count.products > 0) {
    return NextResponse.json(
      { error: `In use by ${label._count.products} products`, count: label._count.products },
      { status: 409 },
    );
  }
  await db.label.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
