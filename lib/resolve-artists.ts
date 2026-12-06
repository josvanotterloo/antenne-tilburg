// Shared by the product POST/PATCH routes: validates that every requested
// artist id still exists (not just the primary one — a missing non-primary
// id used to hit an unhandled ProductArtist FK violation instead of a
// graceful 400) and resolves artistIds[0]'s name for primaryArtistName.
import { NextResponse } from "next/server";

import { normalizeReferenceName } from "@/lib/reference-dedupe";
import { prismaErrorCode } from "@/lib/prisma-error";
import { getRequestId } from "@/lib/log/context";
import { logEvent } from "@/lib/log/log";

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

// Exported once — app/api/admin/artists/[id]/route.ts's rename guard and
// lib/uppercase-names.ts's planner both need the exact same value and must
// never recompute their own copy (a future change to either the constant
// or normalizeReferenceName must not make the three call sites disagree
// about which row is "the" Various Artists entity).
export const VARIOUS_ARTISTS_NORMALIZED_NAME = normalizeReferenceName(VARIOUS_ARTISTS_NAME);

export interface VariousArtistsDelegate {
  findMany(args: {
    where: { normalizedName: string };
  }): Promise<{ id: string; name: string }[]>;
  findFirst(args: {
    where: { name: string };
  }): Promise<{ id: string; name: string } | null>;
  create(args: {
    data: { name: string; normalizedName: string };
  }): Promise<{ id: string; name: string }>;
}

// Looked up two ways and reconciled, not by normalizedName alone:
// - by normalizedName, so a code deploy of VARIOUS_ARTISTS_NAME and the
//   existing-data uppercase script landing out of lockstep still finds the
//   row regardless of which casing is currently stored (see
//   docs/features/uppercase-names.md);
// - by the exact literal name, so a row whose normalizedName hasn't been
//   backfilled yet (schema default "") is still found.
// More than one DISTINCT candidate (e.g. the legacy-imported row and the
// live entity both still present) is a genuine ambiguity — normalizedName
// has no unique constraint or tiebreak, so picking one via a bare findFirst
// would be nondeterministic. This throws instead of guessing, naming every
// candidate, so the caller's save fails loudly rather than possibly
// linking a new product to the wrong (dead) row.
// Named so callers (the product POST/PATCH routes) can catch this specific
// failure and return a readable message instead of an opaque framework 500
// — see the matching comment at each route's call site.
export class VariousArtistsAmbiguousError extends Error {}

export async function resolveVariousArtists(
  delegate: VariousArtistsDelegate,
): Promise<{ id: string; name: string }> {
  const candidates = await findCandidates(delegate);
  if (candidates.length > 1) {
    throw new VariousArtistsAmbiguousError(
      `Ambiguous Various Artists entity: ${candidates.length} candidate rows ` +
        `(${candidates.map((c) => `${c.id}:"${c.name}"`).join(", ")}). Run ` +
        "scripts/uppercase-names.ts's Various Artists cleanup step before " +
        "saving another compilation product.",
    );
  }
  if (candidates.length === 1) return candidates[0];

  try {
    return await delegate.create({
      data: {
        name: VARIOUS_ARTISTS_NAME,
        normalizedName: VARIOUS_ARTISTS_NORMALIZED_NAME,
      },
    });
  } catch (error) {
    // The `name` unique constraint caught a concurrent first-ever save —
    // trades the old single-atomic-upsert's race-freedom (Prisma's upsert
    // only supports a unique-field `where`, and normalizedName is
    // deliberately non-unique — see prisma/schema.prisma) for a
    // catch-and-retry. Re-fetches by exact name, not normalizedName: that's
    // exactly what just failed to insert, so it's always correct here —
    // and robust even if the winner's own normalizedName isn't backfilled.
    if (prismaErrorCode(error) === "P2002") {
      const winner = await delegate.findFirst({ where: { name: VARIOUS_ARTISTS_NAME } });
      if (winner) return winner;
    }
    throw error;
  }
}

async function findCandidates(
  delegate: VariousArtistsDelegate,
): Promise<{ id: string; name: string }[]> {
  const [byNormalized, byExact] = await Promise.all([
    delegate.findMany({ where: { normalizedName: VARIOUS_ARTISTS_NORMALIZED_NAME } }),
    delegate.findFirst({ where: { name: VARIOUS_ARTISTS_NAME } }),
  ]);
  const byId = new Map(byNormalized.map((row) => [row.id, row]));
  if (byExact) byId.set(byExact.id, byExact);
  return [...byId.values()];
}

// Single call site for both product routes (POST and PATCH) — previously
// each route duplicated this try/catch itself, the exact per-route
// duplication lib/prisma-error.ts's own header comment describes happening
// twice before and was built to eliminate. Returning the NextResponse
// directly (rather than throwing or returning a discriminated union)
// mirrors lib/prisma-error.ts's prismaErrorResponse.
//
// The ambiguity is a genuine data problem, not a client input error, so the
// route-level response stays a loud 500 with the actual message (there's a
// concrete next step — run scripts/uppercase-names.ts's cleanup — an
// operator can act on). But returning a normally-completed NextResponse
// from a route handler, instead of throwing, never reaches Next's
// onRequestError (instrumentation.ts) — Sentry's auto-capture only sees
// uncaught exceptions, not a caught-and-answered 500 (see the matching
// comment in app/api/newsletter/route.ts). Logging the structured "error"
// event here is what actually makes this visible, not the status code.
export async function resolveProductArtists(
  delegate: ArtistDelegate & VariousArtistsDelegate,
  data: { isVariousArtists: boolean; artistIds: string[] },
): Promise<{ id: string; name: string }[] | null | NextResponse> {
  try {
    return data.isVariousArtists
      ? [await resolveVariousArtists(delegate)]
      : await resolveArtists(delegate, data.artistIds);
  } catch (error) {
    if (!(error instanceof VariousArtistsAmbiguousError)) throw error;
    logEvent({
      event: "error",
      requestId: getRequestId(),
      where: "lib/resolve-artists.ts:resolveProductArtists",
      errorKind: error.constructor.name,
    });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
