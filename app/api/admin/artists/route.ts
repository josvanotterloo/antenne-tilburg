import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { collectionHandlers, type ReferenceDelegate } from "@/lib/reference-crud";
import { findSimilarArtists } from "@/lib/artist-fuzzy-match";
import { forceCapitals } from "@/lib/force-capitals";
import { extractWords, searchIdsByWordStart } from "@/lib/word-start-search";

// POST (create) still comes from the generic factory even though Artist<->
// Product is a many-to-many (via ProductArtist) rather than the single-FK
// shape Label/Genre/ProductType use — countField picks the right relation
// so the typeahead's productCount reflects productArtists, not products.
// Rename (PATCH) and delete (DELETE) need bespoke handling — see
// ./[id]/route.ts. transformName: forceCapitals is Artist-only (DJ DMDN
// requirement) — Label/Genre/Product Type never pass this option.
//
// GET is bespoke (not the factory's — see lib/reference-crud.ts, still used
// unchanged by Genre/Product Type): word-start matching
// (lib/word-start-search.ts), not the factory's plain substring `contains`.
const { POST: createArtist } = collectionHandlers(
  db.artist as unknown as ReferenceDelegate,
  { countField: "productArtists", transformName: forceCapitals },
);

const SEARCH_LIMIT = 20;

type ArtistRow = { id: string; name: string; _count: { productArtists: number } };

function shape(rows: ArtistRow[]) {
  return rows.map((r) => ({ id: r.id, name: r.name, productCount: r._count.productArtists }));
}

const ARTIST_INCLUDE = { _count: { select: { productArtists: true } as const } };

// A blank query (including one with no letter/digit at all, e.g. "-" or
// "...") is today's unfiltered first page — never "zero results". A real
// query is matched/ordered/capped entirely in SQL (searchIdsByWordStart),
// then hydrated by id — Prisma's `in` doesn't preserve array order, so the
// hydrated rows are re-sorted back into the ids' own (already-ranked) order.
export async function GET(req: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const q = new URL(req.url).searchParams.get("q") ?? "";

  if (extractWords(q).length === 0) {
    const rows = await db.artist.findMany({
      orderBy: { name: "asc" },
      take: SEARCH_LIMIT,
      include: ARTIST_INCLUDE,
    });
    return NextResponse.json(shape(rows as ArtistRow[]));
  }

  const ids = await searchIdsByWordStart(Prisma.sql`"Artist"`, q, SEARCH_LIMIT);
  if (ids.length === 0) return NextResponse.json([]);
  const rows = (await db.artist.findMany({
    where: { id: { in: ids } },
    include: ARTIST_INCLUDE,
  })) as ArtistRow[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ordered = ids
    .map((id) => byId.get(id))
    .filter((r): r is ArtistRow => r !== undefined);
  return NextResponse.json(shape(ordered));
}

// STEP 5c: Artists only, warn-never-block fuzzy "did you mean". The exact
// normalized-name check (5b, inside createArtist) already ran and passed —
// this only ever surfaces a near-but-not-exact match, as a non-blocking hint
// alongside the artist that was just created.
export async function POST(req: Request) {
  const res = await createArtist(req);
  if (res.status !== 201) return res;
  const created = (await res.clone().json()) as { id: string; name: string };
  // The artist is already committed at this point — a failure here (e.g. a
  // transient DB error) must never turn a successful create into an error
  // response; it just means no fuzzy hint this time.
  let candidates: Awaited<ReturnType<typeof findSimilarArtists>> = [];
  try {
    candidates = await findSimilarArtists(created.name, created.id);
  } catch (error) {
    console.error("findSimilarArtists failed after artist create", error);
  }
  if (candidates.length === 0) return res;
  return NextResponse.json({ ...created, candidates }, { status: 201 });
}
