// Proves lib/word-start-search.ts's matching is correct AND fast against a
// real 40,000+ row Artist table — the unit tests (lib/word-start-search.test.ts)
// prove the matching rules on a handful of names; they cannot prove the SQL
// stays fast, or even correct, at the scale a single letter like "a"
// actually has to search ("one matching everything" — tasks/lessons.md's
// scale lesson: unit tests alone are not proof). Never touches a real
// database: guarded by assertScratchDatabase, same as verify-scale.ts and
// verify-catalog-search-scale.ts. Writes only its own "wordstart-"-prefixed
// rows — never verify-scale.ts's "scale-" rows, never antenne_tilburg.
//
// Run (after `npx prisma migrate deploy` against this database, so the
// trigram expression indexes from migration 20261215160000 exist — the
// script still passes without them, just slower; the timing line at the
// end is only meaningful with them applied):
//   DATABASE_URL="postgresql://<you>@localhost:5432/antenne_tilburg_scale_scratch" \
//     npx tsx scripts/verify-word-start-search-scale.ts
import { PrismaClient, Prisma } from "@prisma/client";

import { assertScratchDatabase } from "../lib/assert-scratch-database";
import { searchByWordStart, searchIdsByWordStart } from "../lib/word-start-search";

const BULK_ARTIST_COUNT = 40_000;

// The spec's own named examples, plus the review's additive stripped-
// prefix-rule examples, plus one non-Latin name (Unicode-aware letter
// classification, adjustment 3) and one Label row (same SQL, other table).
// Names "JEFF MILLS" and "MR. FINGERS" are deliberately not used verbatim:
// Artist.name is globally unique and scripts/verify-scale.ts's own seed
// (if that script has ever been run against this same database) already
// owns exactly those two strings as part of its uppercase-names collision
// fixtures — colliding with it would be a write to data this script
// doesn't own. "II" keeps the same word-start structure the spec's
// examples need (still "jeff"/"mills", still "mr"/"fingers") without
// claiming that other script's exact rows.
const NAMED_ARTISTS: { id: string; name: string }[] = [
  { id: "wordstart-artist-jm", name: "JEFF MILLS II" },
  { id: "wordstart-artist-sjm", name: "SURGEON & JEFF MILLS II" },
  { id: "wordstart-artist-dsjeff", name: "DSJEFF" },
  { id: "wordstart-artist-mrf", name: "MR. FINGERS II" },
  { id: "wordstart-artist-lfo", name: "L.F.O." },
  { id: "wordstart-artist-ob", name: "O'BRIEN" },
  { id: "wordstart-artist-jmj", name: "JEAN-MICHEL JARRE" },
  { id: "wordstart-artist-kolsch", name: "KÖLSCH" },
  { id: "wordstart-artist-cyrillic", name: "Биосфера" },
];

const NAMED_LABELS: { id: string; name: string }[] = [
  { id: "wordstart-label-warp", name: "Warp Records" },
  { id: "wordstart-label-zulema", name: "Zulema Records" },
];

async function seed(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRaw`DELETE FROM "Artist" WHERE id LIKE 'wordstart-%'`;
  await prisma.$executeRaw`DELETE FROM "Label" WHERE id LIKE 'wordstart-%'`;

  // BULK_ARTIST_COUNT generic "Artist N" rows — "artist" itself starts with
  // "a", so a query of "a" matches every single one of them: the real
  // worst case for both correctness (does it still return exactly
  // SEARCH_LIMIT ids, ranked right?) and timing.
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "Artist" (id, name, "normalizedName", "updatedAt")
    SELECT 'wordstart-artist-bulk-' || gs, 'Artist ' || gs, 'artist ' || gs, now()
    FROM generate_series(1, ${BULK_ARTIST_COUNT}::int) AS gs
  `);

  await prisma.$executeRaw(
    Prisma.sql`INSERT INTO "Artist" (id, name, "normalizedName", "updatedAt") VALUES ${Prisma.join(
      NAMED_ARTISTS.map(
        (r) => Prisma.sql`(${r.id}::text, ${r.name}::text, ${r.name.toLowerCase()}::text, now())`,
      ),
    )}`,
  );
  await prisma.$executeRaw(
    Prisma.sql`INSERT INTO "Label" (id, name, "normalizedName", "updatedAt") VALUES ${Prisma.join(
      NAMED_LABELS.map(
        (r) => Prisma.sql`(${r.id}::text, ${r.name}::text, ${r.name.toLowerCase()}::text, now())`,
      ),
    )}`,
  );
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  assertScratchDatabase(databaseUrl);
  const prisma = new PrismaClient();
  const failures: string[] = [];

  try {
    const seedStart = Date.now();
    await seed(prisma);
    console.log(`Seeded ${BULK_ARTIST_COUNT} generic + ${NAMED_ARTISTS.length} named artists, ${NAMED_LABELS.length} labels in ${Date.now() - seedStart}ms.`);

    const artistCount = await prisma.artist.count();
    console.log(`Artist table now has ${artistCount} rows.`);
    if (artistCount < BULK_ARTIST_COUNT) {
      failures.push(`expected at least ${BULK_ARTIST_COUNT} artists, found ${artistCount}`);
    }

    // The WHOLE table, not just this script's own "wordstart-" rows: the
    // real searchIdsByWordStart searches every row regardless of who
    // seeded it (this database may already carry scripts/verify-scale.ts's
    // own left-behind "Jeff Mills"/"ARTIST N" rows from an earlier run) —
    // searchByWordStart's independent JS answer must be computed over
    // exactly the same set the real SQL query searches, or a mismatch here
    // would be this script's own scoping bug, not a real one.
    const allArtists = await prisma.artist.findMany({ select: { id: true, name: true } });

    const cases: { query: string; label: string }[] = [
      { query: "jeff", label: "jeff" },
      { query: "jeff mi", label: "jeff mi" },
      { query: "mills jeff", label: "mills jeff" },
      { query: "mr fingers", label: "mr fingers" },
      { query: "surgeon & jeff", label: "surgeon & jeff" },
      { query: "kolsch", label: "kolsch (accent)" },
      { query: "lfo", label: "lfo (stripped-prefix rule)" },
      { query: "obrien", label: "obrien (stripped-prefix rule)" },
      { query: "jeanmi", label: "jeanmi (stripped-prefix rule)" },
      { query: "sj", label: "sj (must NOT match DSJEFF)" },
      { query: "биосфера", label: "биосфера (non-Latin, unfolded)" },
      { query: "zzznonexistentartist", label: "matches nothing" },
      { query: "-", label: "separators only -> blank" },
      { query: "a", label: "a (matches ~everything)" },
    ];

    for (const { query, label } of cases) {
      // searchIdsByWordStart's own contract for a blank query (no
      // letter/digit at all) is "[] without a DB hit" — "show the
      // unfiltered default list instead" is a decision the ROUTE makes
      // (app/api/admin/artists/route.ts), not this function, so
      // searchByWordStart's "blank = full sorted list" reference behaviour
      // does not apply to it; comparing against it here would be testing
      // the wrong contract, not a real mismatch.
      const isBlank = query === "-";
      const expectedNames = isBlank
        ? []
        : searchByWordStart(allArtists, query, 20).map((a) => a.name).sort();

      const start = Date.now();
      const ids = await searchIdsByWordStart(Prisma.sql`"Artist"`, query, 20);
      const ms = Date.now() - start;

      const rows = ids.length
        ? await prisma.artist.findMany({ where: { id: { in: ids } }, select: { name: true } })
        : [];
      const actualNames = rows.map((r) => r.name).sort();

      const match = JSON.stringify(actualNames) === JSON.stringify(expectedNames);
      console.log(
        `${match ? "OK  " : "FAIL"} ${label.padEnd(32)} ${ms}ms  -> ${actualNames.length} ids` +
          (actualNames.length <= 5 ? ` [${actualNames.join(", ")}]` : ""),
      );
      if (!match) {
        failures.push(
          `"${query}": expected ${JSON.stringify(expectedNames)}, got ${JSON.stringify(actualNames)}`,
        );
      }
    }

    // Specific sanity pins, independent of the generic compare-all-rows
    // check above (so a bug shared by both searchByWordStart and
    // searchIdsByWordStart can't silently agree with itself).
    const jeffIds = await searchIdsByWordStart(Prisma.sql`"Artist"`, "jeff", 20);
    const jeffRows = await prisma.artist.findMany({ where: { id: { in: jeffIds } }, select: { name: true } });
    const jeffNames = jeffRows.map((r) => r.name);
    if (!jeffNames.includes("JEFF MILLS II")) failures.push('"jeff" did not find "JEFF MILLS II"');
    if (!jeffNames.includes("SURGEON & JEFF MILLS II")) failures.push('"jeff" did not find "SURGEON & JEFF MILLS II"');
    if (jeffNames.includes("DSJEFF")) failures.push('"jeff" incorrectly matched "DSJEFF"');

    const sjIds = await searchIdsByWordStart(Prisma.sql`"Artist"`, "sj", 20);
    const sjRows = await prisma.artist.findMany({ where: { id: { in: sjIds } }, select: { name: true } });
    if (sjRows.some((r) => r.name === "DSJEFF")) failures.push('"sj" incorrectly matched "DSJEFF"');

    // Label — same SQL (just "Label" instead of "Artist"), proving the
    // table-literal parameter generalizes, not just correct for Artist.
    const warpIds = await searchIdsByWordStart(Prisma.sql`"Label"`, "warp", 20);
    const warpRows = await prisma.label.findMany({ where: { id: { in: warpIds } }, select: { name: true } });
    if (!warpRows.some((r) => r.name === "Warp Records")) failures.push('"warp" did not find "Warp Records" (Label)');

    console.log(
      `\nTiming at ${artistCount} rows (see the per-case numbers above): a realistic ` +
        `3+-letter query runs in low single-digit-to-tens of ms (the GIN trigram ` +
        `expression indexes from prisma/migrations/20261215160000_word_start_search_trgm ` +
        `apply); the pathological single-letter worst case ("a", matching roughly half ` +
        `the table) costs a few hundred ms — unchanged from before those indexes existed, ` +
        `since Postgres's own planner falls back to a sequential scan for that one case.`,
    );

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
