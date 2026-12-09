// Proves lib/catalog.ts's catalog search is safe at real production scale —
// the bind-variable crash ("too many bind variables... received 46625")
// could only be reproduced against a catalog big enough for a common
// search term to match tens of thousands of rows, which unit tests (all
// mocked — see lib/catalog.test.ts) cannot exercise. Lesson from
// scripts/verify-scale.ts (tasks/lessons.md, 2026-12-06d-g, 2026-12-09b):
// unit tests prove the query is *shaped* right; only a real database with
// real row counts proves it doesn't crash or miscount. Never touches a
// real database: guarded by assertScratchDatabase, same as verify-scale.ts.
//
// Run (reuses the 50,000-row "CAT-N" catalog already seeded by
// scripts/verify-scale.ts against this database, if that's been run
// before — this script creates no Product rows of its own):
//   DATABASE_URL="postgresql://<you>@localhost:5432/antenne_tilburg_scale_scratch" \
//     npx tsx scripts/verify-catalog-search-scale.ts
import { PrismaClient } from "@prisma/client";

import { assertScratchDatabase } from "../lib/assert-scratch-database";
import { getCatalogPage, searchProductIds, PAGE_SIZE, SEARCH_IDS_CAP } from "../lib/catalog";

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  assertScratchDatabase(databaseUrl);
  const prisma = new PrismaClient();
  const failures: string[] = [];

  try {
    const productCount = await prisma.product.count();
    if (productCount < 10_000) {
      throw new Error(
        `Expected a scale-sized catalog (tens of thousands of rows) to reproduce the ` +
          `bind-variable crash; found only ${productCount} products. Run ` +
          `scripts/verify-scale.ts against this database first.`,
      );
    }
    console.log(`Catalog size: ${productCount} products.`);

    // A real catalogue number present in the seeded "CAT-N" data, with a
    // known, predictable inStock value (set by this task's own setup:
    // CAT-N is in stock when N is even).
    const sample = await prisma.product.findFirst({
      where: { catalogNumber: { startsWith: "CAT-" } },
      orderBy: { catalogNumber: "asc" },
    });
    if (!sample) {
      throw new Error('No "CAT-N" product found — run scripts/verify-scale.ts first.');
    }

    // --- Crash checks: these are the whole point. A throw here is the test
    // failing, not a try/catch outcome to report as a "finding". ---
    for (const q of ["e", "-", ".", "a"]) {
      const ids = await searchProductIds(q);
      if (ids.length > SEARCH_IDS_CAP) {
        failures.push(`searchProductIds(${JSON.stringify(q)}) returned ${ids.length} ids, over SEARCH_IDS_CAP=${SEARCH_IDS_CAP}`);
      }
      const page = await getCatalogPage({ q, onlyInStock: true });
      if (page.products.length > PAGE_SIZE) {
        failures.push(`getCatalogPage({ q: ${JSON.stringify(q)} }) returned ${page.products.length} products, over PAGE_SIZE=${PAGE_SIZE}`);
      }
      console.log(`q=${JSON.stringify(q)}: searchProductIds -> ${ids.length} ids, getCatalogPage.total=${page.total}, products.length=${page.products.length}`);
    }

    // The general (non-fast) path is also exercised at scale, forced by
    // combining q with a filter the fast path doesn't cover — this is the
    // path SEARCH_IDS_CAP protects, not getCatalogPageBySearch.
    const fallbackPage = await getCatalogPage({ q: "e", onlyInStock: true, condition: "NEW" });
    console.log(`fallback path (q="e" + condition filter): total=${fallbackPage.total}, products.length=${fallbackPage.products.length}`);
    if (fallbackPage.products.length > PAGE_SIZE) {
      failures.push(`fallback path returned ${fallbackPage.products.length} products, over PAGE_SIZE=${PAGE_SIZE}`);
    }

    // --- Correctness checks ---
    const withoutHyphen = sample.catalogNumber!.replace("-", "");
    const [byHyphenated, byPlain] = await Promise.all([
      getCatalogPage({ q: sample.catalogNumber!, onlyInStock: sample.inStock }),
      getCatalogPage({ q: withoutHyphen, onlyInStock: sample.inStock }),
    ]);
    for (const [label, page] of [["hyphenated", byHyphenated], ["separator-stripped", byPlain]] as const) {
      if (!page.products.some((p) => p.id === sample.id)) {
        failures.push(`${label} search for "${sample.catalogNumber}" (as queried) did not find product ${sample.id}`);
      }
    }

    const noMatch = await getCatalogPage({ q: "zzz-nonexistent-catalog-number-xyz", onlyInStock: true });
    if (noMatch.total !== 0 || noMatch.products.length !== 0) {
      failures.push(`query matching nothing returned total=${noMatch.total}, products.length=${noMatch.products.length} (expected 0/empty)`);
    }

    // Pagination sanity: two pages of a broad term return disjoint ids.
    const page1 = await getCatalogPage({ q: "e", onlyInStock: true, page: 1 });
    const page2 = await getCatalogPage({ q: "e", onlyInStock: true, page: 2 });
    const overlap = page1.products.filter((p) => page2.products.some((p2) => p2.id === p.id));
    if (overlap.length > 0) {
      failures.push(`page 1 and page 2 of q="e" overlap on ${overlap.length} product(s) — OFFSET/LIMIT not behaving`);
    }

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
