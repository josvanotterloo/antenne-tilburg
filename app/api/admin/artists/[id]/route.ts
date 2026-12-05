import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { prismaErrorResponse } from "@/lib/prisma-error";
import { VARIOUS_ARTISTS_NORMALIZED_NAME } from "@/lib/resolve-artists";
import {
  normalizeReferenceName,
  findDuplicateByNormalizedName,
} from "@/lib/reference-dedupe";
import { forceCapitals } from "@/lib/force-capitals";

// Bespoke rename/delete for Artist: unlike the generic reference-crud
// factory, rename must also refresh the denormalized primaryArtistName on
// any product where this artist is the position-0 (primary) artist, and the
// delete guard counts through the ProductArtist join instead of a single FK.

type RouteContext = { params: Promise<{ id: string }> };

function readName(body: unknown): string {
  const value = (body as { name?: unknown } | null)?.name;
  return typeof value === "string" ? value.trim() : "";
}

export async function PATCH(req: Request, ctx: RouteContext) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await ctx.params;
  const rawName = readName(await req.json().catch(() => null));
  if (!rawName) {
    return NextResponse.json({ error: "Name is required" }, { status: 400 });
  }
  // Forced to capitals on save (DJ DMDN requirement) — see force-capitals.ts.
  const name = forceCapitals(rawName);
  // Renaming the shared Various Artists entity (see
  // lib/resolve-artists.ts's resolveVariousArtists) would make future VA
  // product saves upsert a second, disconnected entity under the fixed
  // name, silently forking existing VA products from new ones. Checked by
  // normalizedName, not an exact `name` match: a code deploy (this
  // constant) and the existing-data uppercase script can land out of
  // lockstep, so the stored row's casing may briefly disagree with the
  // constant's — normalizedName still matches either way.
  const existing = await db.artist.findUnique({
    where: { id },
    select: { name: true, normalizedName: true },
  });
  if (existing?.normalizedName === VARIOUS_ARTISTS_NORMALIZED_NAME) {
    return NextResponse.json(
      { error: "Cannot rename the shared Various Artists entity" },
      { status: 400 },
    );
  }
  const normalizedName = normalizeReferenceName(name);
  // A rename that doesn't actually change the normalized name must never be
  // blocked by another artist's legacy near-duplicate — see the matching
  // comment in lib/reference-crud.ts's itemHandlers.PATCH.
  const nameUnchanged = existing?.normalizedName === normalizedName;
  if (nameUnchanged) {
    // Nothing the admin actually changed — never force an opportunistic
    // uppercase promotion on an incidental re-save. Promoting existing
    // data is scripts/uppercase-names.ts's job, with its own collision
    // detection; doing it here risks a spurious 409 against an unrelated
    // pre-existing near-duplicate pair that script hasn't resolved yet
    // (see docs/features/uppercase-names.md).
    return NextResponse.json({ id, name: existing!.name });
  }
  if (await findDuplicateByNormalizedName(db.artist, name, id)) {
    return NextResponse.json(
      { error: `"${name}" already exists` },
      { status: 409 },
    );
  }
  try {
    const [updated] = await db.$transaction([
      db.artist.update({
        where: { id },
        data: { name, normalizedName },
      }),
      db.product.updateMany({
        where: { productArtists: { some: { artistId: id, position: 0 } } },
        data: { primaryArtistName: name },
      }),
    ]);
    return NextResponse.json(updated);
  } catch (error) {
    const response = prismaErrorResponse(error, {
      P2002: { status: 409, body: { error: `"${name}" already exists` } },
    });
    if (response) return response;
    throw error;
  }
}

export async function DELETE(_req: Request, ctx: RouteContext) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await ctx.params;
  const item = await db.artist.findUnique({
    where: { id },
    include: { _count: { select: { productArtists: true } } },
  });
  if (!item) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (item._count.productArtists > 0) {
    // Server-enforced delete guard — never trust the UI to hide the button.
    return NextResponse.json(
      {
        error: `In use by ${item._count.productArtists} products`,
        count: item._count.productArtists,
      },
      { status: 409 },
    );
  }
  await db.artist.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
