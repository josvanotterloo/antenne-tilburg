// Proves scripts/uppercase-names.ts is safe at real production scale,
// against a synthetic database far bigger than the e2e scratch database
// ever gives it — the only way the original P2035 crash (32,768 bind
// variables) and the ~31,000-operation transaction-timeout risk could
// actually be reproduced. Never touches a real database: guarded by
// assertScratchDatabase, same as the e2e smoke spec.
//
// Run:
//   createdb antenne_tilburg_scale_scratch
//   psql "$DATABASE_URL" -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm;'
//   npx prisma migrate deploy
//   DATABASE_URL="postgresql://<you>@localhost:5432/antenne_tilburg_scale_scratch" \
//     npx tsx scripts/verify-scale.ts
//
// Re-runnable: seeds under deterministic "scale-"-prefixed ids and clears
// any previous run's rows first.
import { PrismaClient, Prisma } from "@prisma/client";

import { assertScratchDatabase } from "../lib/assert-scratch-database";
import { normalizeReferenceName } from "../lib/reference-dedupe";
import { forceCapitals } from "../lib/force-capitals";
import { parseDatabaseUrl } from "../lib/database-url";
import { sampleRandom } from "../lib/uppercase-names";
import { runUppercaseNames } from "./uppercase-names";

const ARTIST_COUNT = 40_000;
const PRODUCT_COUNT = 50_000;
const SAMPLE_PRODUCT_COUNT = 150;
const SAMPLE_ARTIST_COUNT = 50;

// The 5 real collision pairs from the crash against antenne_tilburg, plus
// the live/legacy Various Artists pair — each gets a distinct, known
// ProductArtist link count so the dry run's read-only collision report
// (ids, names, real link counts) is actually exercised and checkable.
const COLLISION_PAIRS: { id: string; name: string; links: 0 | 1 }[] = [
  { id: "scale-artist-jm1", name: "Jeff Mills", links: 1 },
  { id: "scale-artist-jm2", name: "JEFF MILLS", links: 0 },
  { id: "scale-artist-mf1", name: "Mr. Fingers", links: 1 },
  { id: "scale-artist-mf2", name: "MR. FINGERS", links: 0 },
  { id: "scale-artist-sg1", name: "Surgeon", links: 1 },
  { id: "scale-artist-sg2", name: "SURGEON", links: 0 },
  { id: "scale-artist-bs1", name: "BIOSPHERE", links: 1 },
  { id: "scale-artist-bs2", name: "Biosphere", links: 0 },
  { id: "scale-artist-vr1", name: "VRIL", links: 1 },
  { id: "scale-artist-vr2", name: "Vril", links: 0 },
];

// 1..max as a plain array, sampled via the same shared sampleRandom used by
// scripts/uppercase-names.ts's dry-run output — one implementation for "N
// random rows for a spot-check" (/code-review found two uncoordinated ones).
function randomDistinct(count: number, max: number): number[] {
  const range = Array.from({ length: max }, (_, i) => i + 1);
  return sampleRandom(range, count);
}

async function seed(prisma: PrismaClient): Promise<void> {
  // Re-runnable: clear this script's own rows first (FK-safe order).
  await prisma.$executeRaw`DELETE FROM "ProductArtist" WHERE id LIKE 'scale-%'`;
  await prisma.$executeRaw`DELETE FROM "Product" WHERE id LIKE 'scale-%'`;
  await prisma.$executeRaw`DELETE FROM "Artist" WHERE id LIKE 'scale-%'`;

  const label = await prisma.label.upsert({
    where: { name: "Scale Test Label" },
    update: {},
    create: { name: "Scale Test Label", normalizedName: normalizeReferenceName("Scale Test Label") },
  });
  const productType = await prisma.productType.upsert({
    where: { name: "Scale Test Type" },
    update: {},
    create: { name: "Scale Test Type", normalizedName: normalizeReferenceName("Scale Test Type") },
  });

  // ARTIST_COUNT generic artists, all lowercase, no two colliding — the
  // bulk of what scripts/uppercase-names.ts needs to rename. "updatedAt" is
  // set explicitly: @updatedAt is a Prisma Client-side behavior, not a real
  // Postgres column default (unlike @default(now())), so a raw INSERT that
  // bypasses the client must supply it itself.
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "Artist" (id, name, "normalizedName", "updatedAt")
    SELECT 'scale-artist-' || gs, 'artist ' || gs, 'artist ' || gs, now()
    FROM generate_series(1, ${ARTIST_COUNT}::int) AS gs
  `);

  // The 5 real collision pairs + the live/legacy Various Artists pair.
  const extraArtistRows = [
    ...COLLISION_PAIRS.map((p) => ({ id: p.id, name: p.name })),
    { id: "scale-artist-va-live", name: "Various Artists" },
    { id: "scale-artist-va-legacy", name: "VARIOUS ARTISTS" },
  ];
  await prisma.$executeRaw(
    Prisma.sql`INSERT INTO "Artist" (id, name, "normalizedName", "updatedAt") VALUES ${Prisma.join(
      extraArtistRows.map(
        (r) => Prisma.sql`(${r.id}::text, ${r.name}::text, ${normalizeReferenceName(r.name)}::text, now())`,
      ),
    )}`,
  );

  // PRODUCT_COUNT products, each linked (position 0) to a generic artist,
  // with a lowercase catalogNumber/contents needing uppercasing.
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "Product" (id, title, "primaryArtistName", "catalogNumber", "contents", "labelId", "productTypeId", condition, price, "updatedAt")
    SELECT
      'scale-product-' || gs,
      'Scale Test Product ' || gs,
      'artist ' || (((gs - 1) % ${ARTIST_COUNT}::int) + 1),
      'cat-' || gs,
      'artist name goes here ' || gs,
      ${label.id}::text,
      ${productType.id}::text,
      'NEW'::"Condition",
      9.99,
      now()
    FROM generate_series(1, ${PRODUCT_COUNT}::int) AS gs
  `);
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "ProductArtist" (id, "productId", "artistId", position)
    SELECT
      'scale-link-' || gs,
      'scale-product-' || gs,
      'scale-artist-' || (((gs - 1) % ${ARTIST_COUNT}::int) + 1),
      0
    FROM generate_series(1, ${PRODUCT_COUNT}::int) AS gs
  `);

  // One extra position-1 link per artist that should show 1 real link in
  // the dry run's collision report; the "links: 0" rows get none, and the
  // VA-legacy row gets none either (required for the cleanup-delete path).
  const linked = COLLISION_PAIRS.filter((p) => p.links === 1);
  const extraLinkRows = [
    ...linked.map((p, i) => ({ artistId: p.id, productId: `scale-product-${i + 1}` })),
    { artistId: "scale-artist-va-live", productId: `scale-product-${linked.length + 1}` },
  ];
  await prisma.$executeRaw(
    Prisma.sql`INSERT INTO "ProductArtist" (id, "productId", "artistId", position) VALUES ${Prisma.join(
      extraLinkRows.map(
        (r, i) => Prisma.sql`(${`scale-link-extra-${i}`}::text, ${r.productId}::text, ${r.artistId}::text, 1)`,
      ),
    )}`,
  );
}

async function verifySample(prisma: PrismaClient): Promise<string[]> {
  const mismatches: string[] = [];

  const productIndexes = randomDistinct(SAMPLE_PRODUCT_COUNT, PRODUCT_COUNT);
  const products = await prisma.product.findMany({
    where: { id: { in: productIndexes.map((i) => `scale-product-${i}`) } },
    select: {
      id: true,
      catalogNumber: true,
      contents: true,
      primaryArtistName: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  for (const i of productIndexes) {
    const product = products.find((p) => p.id === `scale-product-${i}`);
    if (!product) {
      mismatches.push(`scale-product-${i}: not found`);
      continue;
    }
    const artistIndex = ((i - 1) % ARTIST_COUNT) + 1;
    const expected = {
      catalogNumber: forceCapitals(`cat-${i}`),
      contents: forceCapitals(`artist name goes here ${i}`),
      primaryArtistName: forceCapitals(`artist ${artistIndex}`),
    };
    if (product.catalogNumber !== expected.catalogNumber) {
      mismatches.push(`scale-product-${i}.catalogNumber: expected "${expected.catalogNumber}", got "${product.catalogNumber}"`);
    }
    if (product.contents !== expected.contents) {
      mismatches.push(`scale-product-${i}.contents: expected "${expected.contents}", got "${product.contents}"`);
    }
    if (product.primaryArtistName !== expected.primaryArtistName) {
      mismatches.push(
        `scale-product-${i}.primaryArtistName: expected "${expected.primaryArtistName}", got "${product.primaryArtistName}"`,
      );
    }
    // lib/catalog.ts's isRestock() treats updatedAt - createdAt > 60s as
    // "recently restocked" (public catalog API, stock pages, newsletter
    // arrivals) -- this migration must never look like a restock, so
    // updatedAt must still equal createdAt (the row's own INSERT-time
    // default, untouched by any of this run's writes).
    if (product.updatedAt.getTime() !== product.createdAt.getTime()) {
      mismatches.push(
        `scale-product-${i}.updatedAt: expected it to equal createdAt (${product.createdAt.toISOString()}), ` +
          `got "${product.updatedAt.toISOString()}" -- this migration must never bump Product.updatedAt`,
      );
    }
  }

  const artistIndexes = randomDistinct(SAMPLE_ARTIST_COUNT, ARTIST_COUNT);
  const artists = await prisma.artist.findMany({
    where: { id: { in: artistIndexes.map((i) => `scale-artist-${i}`) } },
    select: { id: true, name: true, createdAt: true, updatedAt: true },
  });
  for (const i of artistIndexes) {
    const artist = artists.find((a) => a.id === `scale-artist-${i}`);
    const expected = forceCapitals(`artist ${i}`);
    if (!artist) {
      mismatches.push(`scale-artist-${i}: not found`);
    } else {
      if (artist.name !== expected) {
        mismatches.push(`scale-artist-${i}.name: expected "${expected}", got "${artist.name}"`);
      }
      // Unlike Product, nothing reads Artist.updatedAt (grepped, not
      // assumed) -- it's expected to be bumped by the rename write, same
      // as a normal .update() call would do.
      if (artist.updatedAt.getTime() <= artist.createdAt.getTime()) {
        mismatches.push(
          `scale-artist-${i}.updatedAt: expected it to be bumped past createdAt (${artist.createdAt.toISOString()}), ` +
            `got "${artist.updatedAt.toISOString()}"`,
        );
      }
    }
  }

  return mismatches;
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  assertScratchDatabase(databaseUrl);
  const dbName = parseDatabaseUrl(databaseUrl!).name;
  const prisma = new PrismaClient();

  try {
    const seedStart = Date.now();
    await seed(prisma);
    const seedMs = Date.now() - seedStart;

    const dryRunStart = Date.now();
    const dryRunSummary = await runUppercaseNames(prisma, databaseUrl, { apply: false, confirmDb: null });
    const dryRunMs = Date.now() - dryRunStart;

    const applyStart = Date.now();
    const applySummary = await runUppercaseNames(prisma, databaseUrl, { apply: true, confirmDb: dbName });
    const applyMs = Date.now() - applyStart;

    const secondApplyStart = Date.now();
    const secondApplySummary = await runUppercaseNames(prisma, databaseUrl, { apply: true, confirmDb: dbName });
    const secondApplyMs = Date.now() - secondApplyStart;

    const sampleStart = Date.now();
    const mismatches = await verifySample(prisma);
    const sampleMs = Date.now() - sampleStart;

    console.log("\n=== scripts/verify-scale.ts results ===");
    console.log(`Seed:          ${seedMs}ms (${ARTIST_COUNT} artists, ${PRODUCT_COUNT} products)`);
    console.log(`Dry run:       ${dryRunMs}ms`);
    console.log(`Apply:         ${applyMs}ms (${applySummary.statementCount} SQL statements)`);
    console.log(`Second apply:  ${secondApplyMs}ms (${secondApplySummary.statementCount} SQL statements — should be 0)`);
    console.log(`Sample check:  ${sampleMs}ms (${SAMPLE_PRODUCT_COUNT} products + ${SAMPLE_ARTIST_COUNT} artists)`);

    const failures: string[] = [];
    if (dryRunSummary.collisionGroups !== COLLISION_PAIRS.length / 2) {
      failures.push(
        `expected ${COLLISION_PAIRS.length / 2} collision groups in the dry run, got ${dryRunSummary.collisionGroups}`,
      );
    }
    if (!secondApplySummary.wrote || secondApplySummary.statementCount !== 0) {
      failures.push(
        `second --apply was not a no-op: statementCount=${secondApplySummary.statementCount} (expected 0)`,
      );
    }
    if (
      secondApplySummary.artistsRenamed !== 0 ||
      secondApplySummary.catalogNumberUpdates !== 0 ||
      secondApplySummary.contentsUpdates !== 0 ||
      secondApplySummary.primaryArtistNameResyncs !== 0
    ) {
      failures.push(`second --apply found leftover work: ${JSON.stringify(secondApplySummary)}`);
    }
    failures.push(...mismatches);

    if (failures.length > 0) {
      console.error(`\nFAILED (${failures.length} issue(s)):`);
      for (const f of failures) console.error(`  - ${f}`);
      process.exitCode = 1;
    } else {
      console.log("\nAll checks passed.");
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
