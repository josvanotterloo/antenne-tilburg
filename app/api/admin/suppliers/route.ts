import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { prismaErrorResponse } from "@/lib/prisma-error";
import { parseSupplierInput } from "@/lib/supplier-input";
import { INACTIVE_SUPPLIER_DUPLICATE_ERROR } from "@/lib/product-errors";

const SEARCH_LIMIT = 20;

// ?q= typeahead — same contract as lib/reference-crud.ts's GET, so the
// existing Combobox component works against this route unmodified.
// ?activeOnly=1 is opt-in — the default stays unfiltered, so every other
// caller (the Suppliers list's own filtering, the delete-count check, etc.)
// keeps seeing inactive suppliers too. The product and label pickers are
// the only callers that pass it (see docs/features/supplier-active-status.md).
export async function GET(req: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q")?.trim() ?? "";
  const activeOnly = searchParams.get("activeOnly") === "1";
  const suppliers = await db.supplier.findMany({
    where: {
      ...(q ? { name: { contains: q, mode: "insensitive" } } : undefined),
      ...(activeOnly ? { active: true } : undefined),
    },
    orderBy: { name: "asc" },
    take: SEARCH_LIMIT,
  });
  return NextResponse.json(suppliers);
}

// Quick-add (ProductForm's Supplier field, see components/admin/ProductForm.tsx)
// and the plain admin create form both land here. Case-insensitive duplicate
// check is app-level, done via a single collapsed-whitespace exact match —
// no normalizedName column: verified empirically against a real database that
// Prisma's `equals`+`mode: "insensitive"` is a real case-insensitive equality
// check on Postgres, not ILIKE pattern matching, so a literal `%`/`_` in a
// supplier name can't act as a wildcard here. The DB's `name @unique`
// (case-sensitive) stays as the backstop for the exact-same-casing race.
export async function POST(req: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const parsed = parseSupplierInput(await req.json().catch(() => null));
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const name = parsed.data.name.replace(/\s+/g, " ");
  const existing = await db.supplier.findFirst({
    where: { name: { equals: name, mode: "insensitive" } },
    select: { id: true, active: true },
  });
  if (existing) {
    return NextResponse.json(
      {
        error: existing.active
          ? `"${name}" already exists`
          : INACTIVE_SUPPLIER_DUPLICATE_ERROR,
      },
      { status: 409 },
    );
  }
  try {
    const created = await db.supplier.create({ data: { ...parsed.data, name } });
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    const response = prismaErrorResponse(error, {
      P2002: { status: 409, body: { error: `"${name}" already exists` } },
    });
    if (response) return response;
    throw error;
  }
}
