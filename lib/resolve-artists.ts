// Shared by the product POST/PATCH routes: validates that every requested
// artist id still exists (not just the primary one — a missing non-primary
// id used to hit an unhandled ProductArtist FK violation instead of a
// graceful 400) and resolves artistIds[0]'s name for primaryArtistName.
import { normalizeReferenceName } from "@/lib/reference-dedupe";
import { prismaErrorCode } from "@/lib/prisma-error";

export interface ArtistDelegate {
  findMany(args: {
    where: { id: { in: string[] } };
  }): Promise<{ id: string; name: string }[]>;
}

export async function resolveArtists(
  delegate: ArtistDelegate,
  artistIds: string[],
): Promise<{ id: string; name: string }[] | null> {
  const found = await delegate.findMany({ where: { id: { in: artistIds } } });
  if (found.length !== artistIds.length) return null;
  const byId = new Map(found.map((a) => [a.id, a]));
  return artistIds.map((id) => byId.get(id)!);
}

// Shared single source of truth for the Various Artists / compilation
// Artist entity's name — used by the product routes (isVariousArtists
// products) and prisma/seed.ts. Already uppercase (DJ DMDN requirement) —
// hardcoded literal rather than wrapping forceCapitals(...), since it's a
// constant, not user input.
export const VARIOUS_ARTISTS_NAME = "VARIOUS ARTISTS";

const VARIOUS_ARTISTS_NORMALIZED_NAME = normalizeReferenceName(VARIOUS_ARTISTS_NAME);

export interface VariousArtistsDelegate {
  findFirst(args: {
    where: { normalizedName: string };
  }): Promise<{ id: string; name: string } | null>;
  create(args: {
    data: { name: string; normalizedName: string };
  }): Promise<{ id: string; name: string }>;
}

// Idempotent find-or-create for the shared "Various Artists" entity.
// Looked up by normalizedName, not an exact `name` match — the
// existing-data uppercase script and a code deploy of this constant can
// land out of lockstep, so the stored row's casing may briefly disagree
// with VARIOUS_ARTISTS_NAME's; normalizedName still finds the same row
// either way (see docs/features/uppercase-names.md). This trades the old
// single-atomic-upsert's race-freedom (Prisma's upsert only supports a
// unique-field `where`, and normalizedName is deliberately non-unique —
// see prisma/schema.prisma) for a catch-and-retry: a concurrent first-ever
// VA save loses the `name` unique-constraint race on create (P2002) and
// re-fetches the row the other request just committed, instead of
// surfacing a 500 for what is, from the caller's perspective, a successful
// idempotent resolve.
export async function resolveVariousArtists(
  delegate: VariousArtistsDelegate,
): Promise<{ id: string; name: string }> {
  const existing = await delegate.findFirst({
    where: { normalizedName: VARIOUS_ARTISTS_NORMALIZED_NAME },
  });
  if (existing) return existing;
  try {
    return await delegate.create({
      data: {
        name: VARIOUS_ARTISTS_NAME,
        normalizedName: VARIOUS_ARTISTS_NORMALIZED_NAME,
      },
    });
  } catch (error) {
    if (prismaErrorCode(error) === "P2002") {
      const winner = await delegate.findFirst({
        where: { normalizedName: VARIOUS_ARTISTS_NORMALIZED_NAME },
      });
      if (winner) return winner;
    }
    throw error;
  }
}
