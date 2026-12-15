import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { prismaErrorResponse } from "@/lib/prisma-error";
import { parseLabelInput } from "@/lib/label-input";
import {
  normalizeReferenceName,
  findDuplicateByNormalizedName,
} from "@/lib/reference-dedupe";
import { extractWords, searchIdsByWordStart } from "@/lib/word-start-search";

const SEARCH_LIMIT = 20;

const LABEL_INCLUDE = { _count: { select: { products: true } as const }, supplier: true };

type LabelRow = {
  id: string;
  name: string;
  _count: { products: number };
  supplier: { id: string; name: string } | null;
};

function shape(rows: LabelRow[]) {
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    productCount: r._count.products,
    supplierId: r.supplier?.id ?? null,
    supplierName: r.supplier?.name ?? null,
  }));
}

// Bespoke, not lib/reference-crud.ts's generic factory — Label carries an
// optional supplierId that Genre/ProductType don't, same reason Supplier
// already has its own route file. Search is word-start matching
// (lib/word-start-search.ts), not a plain substring `contains` — see
// app/api/admin/artists/route.ts for the identical shape/reasoning. A blank
// query (including one of only separators) is today's unfiltered first
// page, never "zero results".
export async function GET(req: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const q = new URL(req.url).searchParams.get("q") ?? "";

  if (extractWords(q).length === 0) {
    const rows = await db.label.findMany({
      orderBy: { name: "asc" },
      take: SEARCH_LIMIT,
      include: LABEL_INCLUDE,
    });
    return NextResponse.json(shape(rows as LabelRow[]));
  }

  const ids = await searchIdsByWordStart(Prisma.sql`"Label"`, q, SEARCH_LIMIT);
  if (ids.length === 0) return NextResponse.json([]);
  const rows = (await db.label.findMany({
    where: { id: { in: ids } },
    include: LABEL_INCLUDE,
  })) as LabelRow[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ordered = ids
    .map((id) => byId.get(id))
    .filter((r): r is LabelRow => r !== undefined);
  return NextResponse.json(shape(ordered));
}

export async function POST(req: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const parsed = parseLabelInput(await req.json().catch(() => null));
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  if (await findDuplicateByNormalizedName(db.label, parsed.data.name)) {
    return NextResponse.json(
      { error: `"${parsed.data.name}" already exists` },
      { status: 409 },
    );
  }
  try {
    const created = await db.label.create({
      data: {
        name: parsed.data.name,
        normalizedName: normalizeReferenceName(parsed.data.name),
        supplierId: parsed.data.supplierId,
      },
      include: { supplier: true },
    });
    return NextResponse.json(
      {
        id: created.id,
        name: created.name,
        supplierId: created.supplier?.id ?? null,
        supplierName: created.supplier?.name ?? null,
      },
      { status: 201 },
    );
  } catch (error) {
    // Same P2003-not-P2025 reasoning as labels/[id]/route.ts's PATCH: a
    // dangling supplierId is a scalar FK violation on create too.
    const response = prismaErrorResponse(error, {
      P2002: { status: 409, body: { error: `"${parsed.data.name}" already exists` } },
      P2003: { status: 400, body: { error: "Selected supplier no longer exists" } },
    });
    if (response) return response;
    throw error;
  }
}
