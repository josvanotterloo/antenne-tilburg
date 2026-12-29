// Proves the admin artist catalog page's query (lib/catalog.ts's
// getArtistCatalogPage, and its link-resolution sibling
// resolveContentsArtistLinks) is correct and fast against a realistic
// number of Various Artists compilations — the free-text `contents`
// field is the only place a compilation's contributors are recorded (see
// docs/features/various-artists-compilations.md), so the matching rule
// (split on commas, trim, case-insensitive, one trailing period ignored
// on either side, whole entries only — never split on "&"/"VS") only
// really proves itself against real SQL, not by reading the code. Never
// touches a real database: guarded by assertScratchDatabase, same as
// scripts/verify-scale.ts.
//
// Run:
//   DATABASE_URL="postgresql://<you>@localhost:5432/antenne_tilburg_scale_scratch" \
//     npx tsx scripts/verify-artist-page-scale.ts
//
// Re-runnable: seeds under a deterministic "scale-artist-page-"-prefixed
// title and clears any previous run's rows/artists first.
import { PrismaClient } from "@prisma/client";

import { assertScratchDatabase } from "../lib/assert-scratch-database";
import { getArtistCatalogPage, resolveContentsArtistLinks } from "../lib/catalog";

const TITLE_PREFIX = "scale-artist-page-";
const SEED_COUNT = 8_200;
const JEFF_MILLS = "JEFF MILLS";
const COLLAB = "DJ OPTIV & RYME TYME";
// Two distinct Artist rows that normalize to the same entry — differing
// only by case and a trailing period — used to prove the DISTINCT ON
// tiebreaker added after code review resolves deterministically (lowest
// id) instead of depending on arbitrary row order.
const DUPE_A = "DUPE TEST";
const DUPE_B = "dupe test.";

async function cleanup(db: PrismaClient) {
  await db.product.deleteMany({ where: { title: { startsWith: TITLE_PREFIX } } });
  await db.artist.deleteMany({
    where: { name: { in: [JEFF_MILLS, COLLAB, "TERO", "JEFF MILLSAP", DUPE_A, DUPE_B] } },
  });
}

async function seed(db: PrismaClient) {
  const label = await db.label.findFirstOrThrow();
  const productType = await db.productType.findFirstOrThrow();

  // SEED_COUNT realistic compilations: a name with an internal period
  // (V.U.L.V.A.), a collaboration entry joined by "&" that must never be
  // split, and the target artist with a trailing period at the end of
  // the list — exactly the shape reported from the real catalog.
  const batch = 500;
  for (let i = 0; i < SEED_COUNT; i += batch) {
    const n = Math.min(batch, SEED_COUNT - i);
    await db.product.createMany({
      data: Array.from({ length: n }, (_, j) => ({
        title: `${TITLE_PREFIX}${i + j}`,
        labelId: label.id,
        productTypeId: productType.id,
        condition: "NEW" as const,
        price: "19.99",
        isVariousArtists: true,
        contents: `V.U.L.V.A., ${COLLAB}, ${JEFF_MILLS}, TERO.`,
        primaryArtistName: "VARIOUS ARTISTS",
      })),
    });
  }

  // A distractor: contains only a near-miss name, never the real one —
  // must never match a Jeff Mills search.
  await db.product.create({
    data: {
      title: `${TITLE_PREFIX}distractor`,
      labelId: label.id,
      productTypeId: productType.id,
      condition: "NEW",
      price: "9.99",
      isVariousArtists: true,
      contents: "JEFF MILLSAP, SOMEONE ELSE.",
      primaryArtistName: "VARIOUS ARTISTS",
    },
  });

  // An empty-contents compilation (simulating the real catalog's 366) —
  // must appear on no artist's page at all.
  await db.product.create({
    data: {
      title: `${TITLE_PREFIX}empty-contents`,
      labelId: label.id,
      productTypeId: productType.id,
      condition: "NEW",
      price: "9.99",
      isVariousArtists: true,
      contents: null,
      primaryArtistName: "VARIOUS ARTISTS",
    },
  });

  const jeffMills = await db.artist.upsert({
    where: { name: JEFF_MILLS },
    update: {},
    create: { name: JEFF_MILLS, normalizedName: "jeff mills" },
  });
  const collab = await db.artist.upsert({
    where: { name: COLLAB },
    update: {},
    create: { name: COLLAB, normalizedName: "dj optiv & ryme tyme" },
  });
  const tero = await db.artist.upsert({
    where: { name: "TERO" },
    update: {},
    create: { name: "TERO", normalizedName: "tero" },
  });
  const dupeA = await db.artist.upsert({
    where: { name: DUPE_A },
    update: {},
    create: { name: DUPE_A, normalizedName: "dupe test" },
  });
  const dupeB = await db.artist.upsert({
    where: { name: DUPE_B },
    update: {},
    create: { name: DUPE_B, normalizedName: "dupe test." },
  });

  return { jeffMills, collab, tero, dupeA, dupeB };
}

async function main() {
  assertScratchDatabase(process.env.DATABASE_URL);
  const db = new PrismaClient();
  const failures: string[] = [];

  try {
    await cleanup(db);

    const seedStart = Date.now();
    const { jeffMills, collab, tero, dupeA, dupeB } = await seed(db);
    const seedMs = Date.now() - seedStart;

    const everythingStart = Date.now();
    const everything = await getArtistCatalogPage(jeffMills.id, JEFF_MILLS, {});
    const everythingMs = Date.now() - everythingStart;

    const nothingStart = Date.now();
    const nothing = await getArtistCatalogPage("does-not-exist", "NOBODY REAL ARTIST", {});
    const nothingMs = Date.now() - nothingStart;

    const collabFull = await getArtistCatalogPage(collab.id, COLLAB, {});
    const collabPartial = await getArtistCatalogPage(collab.id, "DJ OPTIV", {});
    const trailingPeriod = await getArtistCatalogPage(tero.id, "TERO", {});
    const linkMap = await resolveContentsArtistLinks(["TERO.", "V.U.L.V.A.", COLLAB]);

    console.log("\n=== scripts/verify-artist-page-scale.ts results ===");
    console.log(`Seed:                ${seedMs}ms (${SEED_COUNT} compilations)`);
    console.log(`Jeff Mills (match):  ${everythingMs}ms, total=${everything.total}`);
    console.log(`Unknown id (no match): ${nothingMs}ms, total=${nothing.total}`);

    // "Jeff Mills matches the seeded rows" — and, since the un-escaped
    // trailing-period regex bug silently truncated "JEFF MILLS" to
    // "JEFF MILL" before comparing, this is also the regression test for
    // that bug: it returned 0 instead of SEED_COUNT when the bug was
    // present (confirmed by hand while building this feature).
    if (everything.total !== SEED_COUNT) {
      failures.push(
        `expected Jeff Mills to match all ${SEED_COUNT} seeded compilations, got ${everything.total} (regression: an unescaped trailing-period regex would silently truncate "JEFF MILLS" and return 0)`,
      );
    }
    // "JEFF MILLSAP is excluded" — proven by the total being exactly
    // SEED_COUNT, not SEED_COUNT + 1 for the distractor row.

    if (nothing.total !== 0) {
      failures.push(`expected no matches for an unknown artist, got ${nothing.total}`);
    }

    // "the collaboration entry matches only as a whole"
    if (collabFull.total !== SEED_COUNT) {
      failures.push(
        `expected the full collaboration entry "${COLLAB}" to match all ${SEED_COUNT} rows, got ${collabFull.total}`,
      );
    }
    if (collabPartial.total !== 0) {
      failures.push(
        `expected "DJ OPTIV" alone to match nothing (never split on "&"), got ${collabPartial.total}`,
      );
    }

    // "the trailing period case" — every seeded row's contents ends
    // "..., TERO.", but the Artist is stored as plain "TERO" with no
    // period; getArtistCatalogPage must still match it.
    if (trailingPeriod.total !== SEED_COUNT) {
      failures.push(
        `expected "TERO" to match all ${SEED_COUNT} rows despite the trailing period in contents, got ${trailingPeriod.total}`,
      );
    }

    // Link resolution (catalog-list rendering) uses the identical
    // normalization — "TERO." must resolve despite the entry's trailing
    // period not matching the stored artist name's lack of one, and
    // "V.U.L.V.A." (internal periods) must resolve to itself.
    if (linkMap.get("TERO.")?.name !== "TERO") {
      failures.push(`expected "TERO." to resolve to artist "TERO", got ${JSON.stringify(linkMap.get("TERO."))}`);
    }
    if (linkMap.get("V.U.L.V.A.")) {
      failures.push(`"V.U.L.V.A." has no seeded Artist row — expected no match, got a resolution`);
    }
    if (linkMap.get(COLLAB)?.name !== COLLAB) {
      failures.push(`expected "${COLLAB}" to resolve to itself, got ${JSON.stringify(linkMap.get(COLLAB))}`);
    }

    // Two Artist rows normalizing to the same entry (DUPE_A/DUPE_B differ
    // only by case and a trailing period) must resolve deterministically
    // to the lowest id, not to whichever row Postgres happens to return
    // last.
    const expectedDupeId = dupeA.id < dupeB.id ? dupeA.id : dupeB.id;
    const dupeLinkMap = await resolveContentsArtistLinks([DUPE_B]);
    if (dupeLinkMap.get(DUPE_B)?.id !== expectedDupeId) {
      failures.push(
        `expected "${DUPE_B}" to resolve to the lowest-id artist (${expectedDupeId}), got ${JSON.stringify(dupeLinkMap.get(DUPE_B))}`,
      );
    }

    // "an empty contents matching nothing" — the empty-contents
    // compilation must never appear on any artist's page, Jeff Mills's
    // included even though every other seeded row does match him.
    const emptyContentsRow = await db.product.findFirstOrThrow({
      where: { title: `${TITLE_PREFIX}empty-contents` },
      select: { id: true },
    });
    if (everything.products.some((p) => p.id === emptyContentsRow.id)) {
      failures.push("the empty-contents compilation wrongly appeared on Jeff Mills's page");
    }

    if (failures.length > 0) {
      console.error(`\nFAILED (${failures.length} issue(s)):`);
      for (const f of failures) console.error(`  - ${f}`);
      process.exitCode = 1;
    } else {
      console.log("\nAll checks passed.");
    }
  } finally {
    await cleanup(db);
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
