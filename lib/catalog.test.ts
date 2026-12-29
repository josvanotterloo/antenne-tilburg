// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import fc from "fast-check";

vi.mock("@/lib/db", () => ({
  db: {
    $queryRaw: vi.fn(),
    product: { findMany: vi.fn(), count: vi.fn() },
  },
}));

vi.mock("@/lib/log/log", () => ({ logEvent: vi.fn() }));

import {
  JUST_IN_DAYS,
  PAGE_SIZE,
  buildCatalogWhere,
  buildCatalogOrderBy,
  parsePage,
  pageToSkip,
  pageCount,
  searchProductIds,
  SEARCH_IDS_CAP,
  getCatalogPage,
  CATALOG_INCLUDE,
  getArtistCatalogPage,
  splitContentsEntries,
  resolveContentsArtistLinks,
  resolveContentsArtistLinksForProducts,
  getLatestProducts,
  isJustIn,
  catalogPageNumbers,
  weekRange,
  shopDayRange,
  shopDateISO,
  shopMonthRange,
  shopMonthISO,
  shiftMonth,
  isRestock,
  composeProductDescription,
  shopDisplayDate,
  shopDisplayTime,
} from "@/lib/catalog";
import { db } from "@/lib/db";
import { logEvent } from "@/lib/log/log";

describe("constants", () => {
  it("exposes JUST_IN_DAYS=30 and PAGE_SIZE=50", () => {
    expect(JUST_IN_DAYS).toBe(30);
    expect(PAGE_SIZE).toBe(50);
  });
});

describe("buildCatalogWhere", () => {
  it("is empty with no filters", () => {
    expect(buildCatalogWhere({})).toEqual({});
  });

  it("filters by any of the given artist ids", () => {
    expect(buildCatalogWhere({ artistIds: ["a1", "a2"] })).toEqual({
      productArtists: { some: { artistId: { in: ["a1", "a2"] } } },
    });
  });

  it("ignores an empty artistIds array", () => {
    expect(buildCatalogWhere({ artistIds: [] })).toEqual({});
  });

  it("maps scalar filters", () => {
    expect(
      buildCatalogWhere({
        labelId: "l1",
        productTypeId: "t1",
        condition: "NEW",
      }),
    ).toEqual({
      labelId: "l1",
      productTypeId: "t1",
      condition: "NEW",
    });
  });

  it("filters by genre via the ProductGenre join", () => {
    expect(buildCatalogWhere({ genreId: "g1" })).toEqual({
      productGenres: { some: { genreId: "g1" } },
    });
  });

  it("adds inStock only when onlyInStock is set", () => {
    expect(buildCatalogWhere({ onlyInStock: true })).toEqual({ inStock: true });
    expect(buildCatalogWhere({ onlyInStock: false })).toEqual({});
  });

  it("adds a createdAt lower bound for justIn using JUST_IN_DAYS", () => {
    const now = new Date("2026-07-03T00:00:00.000Z");
    const where = buildCatalogWhere({ justIn: true, now });
    const gte = (where.createdAt as { gte: Date }).gte;
    expect(gte.getTime()).toBe(now.getTime() - JUST_IN_DAYS * 86_400_000);
  });

  it("restricts to FTS-matched ids when provided", () => {
    expect(buildCatalogWhere({ ids: ["a", "b"] })).toEqual({
      id: { in: ["a", "b"] },
    });
  });

  it("combines everything", () => {
    const now = new Date("2026-07-03T00:00:00.000Z");
    const where = buildCatalogWhere({
      genreId: "g1",
      condition: "SECONDHAND",
      onlyInStock: true,
      justIn: true,
      ids: ["x"],
      now,
    });
    expect(where.productGenres).toEqual({ some: { genreId: "g1" } });
    expect(where.condition).toBe("SECONDHAND");
    expect(where.inStock).toBe(true);
    expect(where.id).toEqual({ in: ["x"] });
    expect(where.createdAt).toBeDefined();
  });
});

describe("buildCatalogOrderBy", () => {
  it("defaults to newest first", () => {
    expect(buildCatalogOrderBy()).toEqual({ createdAt: "desc" });
    expect(buildCatalogOrderBy("date")).toEqual({ createdAt: "desc" });
    expect(buildCatalogOrderBy("date", "asc")).toEqual({ createdAt: "asc" });
  });

  it("sorts by primaryArtistName (asc default) with title as tiebreaker", () => {
    expect(buildCatalogOrderBy("artist")).toEqual([
      { primaryArtistName: "asc" },
      { title: "asc" },
    ]);
    expect(buildCatalogOrderBy("artist", "desc")).toEqual([
      { primaryArtistName: "desc" },
      { title: "asc" },
    ]);
  });

  it("sorts by label name", () => {
    expect(buildCatalogOrderBy("label")).toEqual({ label: { name: "asc" } });
    expect(buildCatalogOrderBy("label", "desc")).toEqual({
      label: { name: "desc" },
    });
  });

  it("sorts by product type name", () => {
    expect(buildCatalogOrderBy("type")).toEqual({
      productType: { name: "asc" },
    });
    expect(buildCatalogOrderBy("type", "desc")).toEqual({
      productType: { name: "desc" },
    });
  });

  it("sorts by title", () => {
    expect(buildCatalogOrderBy("title")).toEqual({ title: "asc" });
    expect(buildCatalogOrderBy("title", "desc")).toEqual({ title: "desc" });
  });
});

describe("pagination math", () => {
  it("parsePage clamps to >= 1", () => {
    expect(parsePage(undefined)).toBe(1);
    expect(parsePage("0")).toBe(1);
    expect(parsePage("-4")).toBe(1);
    expect(parsePage("abc")).toBe(1);
    expect(parsePage("3")).toBe(3);
    expect(parsePage(5)).toBe(5);
  });

  it("pageToSkip = (page-1)*PAGE_SIZE", () => {
    expect(pageToSkip(1)).toBe(0);
    expect(pageToSkip("3")).toBe(100);
    expect(pageToSkip(undefined)).toBe(0);
  });

  it("pageCount rounds up, min 1", () => {
    expect(pageCount(0)).toBe(1);
    expect(pageCount(50)).toBe(1);
    expect(pageCount(51)).toBe(2);
    expect(pageCount(120)).toBe(3);
  });
});

describe("catalogPageNumbers", () => {
  it("returns a bounded window that never lists every page", () => {
    expect(catalogPageNumbers(1, 1)).toEqual([1]);
    expect(catalogPageNumbers(1, 5)).toEqual([1, 2, 5]);
    expect(catalogPageNumbers(3, 10)).toEqual([1, 2, 3, 4, 10]);
    expect(catalogPageNumbers(10, 10)).toEqual([1, 9, 10]);
    // even with 200 pages the window stays small
    expect(catalogPageNumbers(100, 200)).toEqual([1, 99, 100, 101, 200]);
  });
});

describe("isJustIn", () => {
  const now = new Date("2026-07-03T00:00:00.000Z").getTime();
  it("is true within the JUST_IN_DAYS window", () => {
    expect(isJustIn(new Date("2026-07-01T00:00:00.000Z"), now)).toBe(true);
  });
  it("is false outside the window", () => {
    expect(isJustIn(new Date("2026-05-01T00:00:00.000Z"), now)).toBe(false);
  });
});

describe("searchProductIds", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns [] for a blank query without touching the db", async () => {
    expect(await searchProductIds("  ")).toEqual([]);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it("returns matched ids for a real query", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([{ id: "p1" }, { id: "p2" }]);
    const ids = await searchProductIds("surgeon");
    expect(ids).toEqual(["p1", "p2"]);
    // the term is passed through the tagged-template values
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as { values: unknown[] };
    expect(arg.values).toContain("surgeon");
  });

  it("combines full-text with trigram partial + similarity matching", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([] as never);
    await searchProductIds("bio");
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as {
      text: string;
      values: unknown[];
    };
    expect(arg.text).toContain("websearch_to_tsquery"); // full-word FTS
    expect(arg.text.toUpperCase()).toContain("ILIKE"); // partial / substring
    expect(arg.text).toContain("EXISTS"); // artist match via ProductArtist/Artist join
    expect(arg.text).toMatch(/a\.name % \$/); // trigram similarity on Artist.name
    expect(arg.values).toContain("bio"); // FTS + similarity term
    expect(arg.values).toContain("%bio%"); // ILIKE partial pattern
  });

  it("matches products by label name via an EXISTS join on Product.labelId", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([{ id: "p1" }] as never);
    const ids = await searchProductIds("Tresor");
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as {
      text: string;
      values: unknown[];
    };
    expect(arg.text).toContain('"Label"'); // label match via Product.labelId join
    expect(arg.text).toMatch(/l\.name % \$/); // trigram similarity on Label.name
    expect(arg.text.toUpperCase()).toMatch(/L\.NAME ILIKE/); // partial/substring on Label.name
    expect(arg.values).toContain("Tresor");
    expect(ids).toEqual(["p1"]);
  });

  it("matches products by genre name via an EXISTS join on ProductGenre", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([{ id: "p1" }] as never);
    const ids = await searchProductIds("Techno");
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as {
      text: string;
      values: unknown[];
    };
    expect(arg.text).toContain('"ProductGenre"'); // genre match via ProductGenre join
    expect(arg.text).toMatch(/g\.name % \$/); // trigram similarity on Genre.name
    expect(arg.text.toUpperCase()).toMatch(/G\.NAME ILIKE/); // partial/substring on Genre.name
    expect(arg.values).toContain("Techno");
    expect(ids).toEqual(["p1"]);
  });

  it("matches products by a name appearing in the contents field (VA compilations)", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([{ id: "p1" }] as never);
    const ids = await searchProductIds("Surgeon");
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as {
      text: string;
      values: unknown[];
    };
    expect(arg.text).toMatch(/p\.contents % \$/); // trigram similarity on Product.contents
    expect(arg.text.toUpperCase()).toMatch(/P\.CONTENTS ILIKE/); // partial/substring on Product.contents
    expect(arg.values).toContain("Surgeon");
    expect(ids).toEqual(["p1"]);
  });

  it("escapes LIKE wildcards in the partial pattern", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([] as never);
    await searchProductIds("50%_off");
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as {
      values: unknown[];
    };
    expect(arg.values).toContain("%50\\%\\_off%");
  });

  it("matches products by catalog number via a case-insensitive ILIKE comparison", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([{ id: "p1" }] as never);
    const ids = await searchProductIds("BB004");
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as {
      text: string;
      values: unknown[];
    };
    expect(arg.text).toMatch(/translate\(p\."catalogNumber"/); // separator-stripped comparison
    expect(arg.text.toUpperCase()).toMatch(/\) ILIKE \$/);
    expect(arg.values).toContain("%BB004%");
    expect(ids).toEqual(["p1"]);
  });

  it("compares catalog numbers with ILIKE specifically, not a case-sensitive LIKE/exact match", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([{ id: "p1" }] as never);
    const ids = await searchProductIds("bb004");
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as { text: string };
    // the ILIKE must belong to the catalogNumber clause itself (tied to
    // the same translate(...) call), not merely appear somewhere else in
    // the query (title/contents already use ILIKE) — a lowercase typed
    // term only works against an uppercase stored number if this
    // specific comparison is case-insensitive.
    expect(arg.text).toMatch(/translate\(p\."catalogNumber"[^)]*\)\s*ILIKE/);
    expect(ids).toEqual(["p1"]);
  });

  it("is tolerant of separators: spaces, hyphens and dots are stripped from both the typed term and the stored value before comparing", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([] as never);
    await searchProductIds("ZR-001");
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as {
      text: string;
      values: unknown[];
    };
    // "ZR-001" typed is stripped to "ZR001" before being compared against
    // the stored catalogNumber, itself stripped the same way by
    // translate() in the SQL — so "ZR-001", "ZR 001" and "ZR001" all
    // match each other regardless of which form is stored or typed.
    expect(arg.text).toMatch(/translate\(p\."catalogNumber"[^)]*\)\s*ILIKE/);
    expect(arg.values).toContain("%ZR001%");
  });

  it("keeps the catalog number clause OR'd alongside the existing clauses, so a query that could match either an artist or a catalog number still works", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([{ id: "p1" }] as never);
    await searchProductIds("Surgeon");
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as { text: string };
    expect(arg.text).toContain("ProductArtist"); // artist match still present
    expect(arg.text).toMatch(/translate\(p\."catalogNumber"/); // catalog number match still present
  });

  it.each(["-", ".", " - . ", "---"])(
    "treats a query of only separators (%j) as blank — no non-separator character carries any real signal, for the catalog-number clause or any other",
    async (q) => {
      expect(await searchProductIds(q)).toEqual([]);
      expect(db.$queryRaw).not.toHaveBeenCalled();
    },
  );

  it("caps the number of ids a single query can ever materialize", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([] as never);
    await searchProductIds("e");
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as {
      text: string;
      values: unknown[];
    };
    expect(arg.text.toUpperCase()).toMatch(/LIMIT \$\d+\s*$/);
    expect(arg.values).toContain(SEARCH_IDS_CAP);
  });

  it("logs when the cap is hit, since ids beyond it are silently dropped (not a correctness guarantee)", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue(
      Array.from({ length: SEARCH_IDS_CAP }, (_, i) => ({ id: `p${i}` })) as never,
    );
    await searchProductIds("e");
    expect(logEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: "catalog.search.capped", cap: SEARCH_IDS_CAP }),
    );
  });

  it("does not log when the result is under the cap", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([{ id: "p1" }] as never);
    await searchProductIds("Surgeon");
    expect(logEvent).not.toHaveBeenCalled();
  });
});

describe("getCatalogPage", () => {
  beforeEach(() => vi.clearAllMocks());

  it("runs findMany + count with pagination and returns a paged result", async () => {
    vi.mocked(db.product.findMany).mockResolvedValue([{ id: "p1" }] as never);
    vi.mocked(db.product.count).mockResolvedValue(120 as never);

    const res = await getCatalogPage({ page: "2", onlyInStock: true });

    expect(res.total).toBe(120);
    expect(res.page).toBe(2);
    expect(res.pageCount).toBe(3);
    expect(res.products).toHaveLength(1);
    const arg = vi.mocked(db.product.findMany).mock.calls[0][0] as {
      skip: number;
      take: number;
    };
    expect(arg.skip).toBe(50);
    expect(arg.take).toBe(PAGE_SIZE);
  });

  it("does not run FTS when there is no q", async () => {
    vi.mocked(db.product.findMany).mockResolvedValue([] as never);
    vi.mocked(db.product.count).mockResolvedValue(0 as never);

    await getCatalogPage({ onlyInStock: true });

    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it.each(["-", ".", "---"])(
    "treats a q of only separators (%j) exactly like no q at all — no FTS, no narrowing to matched ids",
    async (q) => {
      vi.mocked(db.product.findMany).mockResolvedValue([] as never);
      vi.mocked(db.product.count).mockResolvedValue(0 as never);

      await getCatalogPage({ q, onlyInStock: true });

      expect(db.$queryRaw).not.toHaveBeenCalled();
      const where = (
        vi.mocked(db.product.findMany).mock.calls[0][0] as { where: { id?: unknown } }
      ).where;
      expect(where.id).toBeUndefined();
    },
  );

  // q + onlyInStock (no other filter, default/"date" sort) is the one
  // combination the admin catalog page actually uses — it counts and pages
  // entirely in SQL (getCatalogPageBySearch) rather than materializing an
  // id array into Prisma's `id: { in: ... } }`, which is what let a common
  // search term crash the page before (bug report: "too many bind
  // variables... received 46625"). Prisma.sql's own count/id-page queries
  // are asserted on directly, not db.product.count/findMany's `where`,
  // since the count/pagination now happen in the raw queries themselves.
  describe("the q + onlyInStock fast path", () => {
    beforeEach(() => vi.clearAllMocks());

    it("counts and pages via SQL, then hydrates only the bounded page of ids through Prisma", async () => {
      vi.mocked(db.$queryRaw)
        .mockResolvedValueOnce([{ total: 2 }] as never) // count query
        .mockResolvedValueOnce([{ id: "p9" }, { id: "p10" }] as never); // id-page query
      vi.mocked(db.product.findMany).mockResolvedValue([{ id: "p9" }, { id: "p10" }] as never);

      const res = await getCatalogPage({ q: "surgeon", onlyInStock: true });

      expect(db.$queryRaw).toHaveBeenCalledTimes(2);
      const countArg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as {
        text: string;
        values: unknown[];
      };
      expect(countArg.text.toUpperCase()).toContain("COUNT(*)");
      expect(countArg.text).toContain('"inStock"');
      expect(countArg.values).toContain("surgeon");

      const idPageArg = vi.mocked(db.$queryRaw).mock.calls[1][0] as unknown as {
        text: string;
      };
      expect(idPageArg.text.toUpperCase()).toContain("LIMIT");
      expect(idPageArg.text.toUpperCase()).toContain("OFFSET");

      expect(db.product.count).not.toHaveBeenCalled();
      const findManyArg = vi.mocked(db.product.findMany).mock.calls[0][0] as {
        where: { id?: { in: string[] } };
      };
      expect(findManyArg.where.id).toEqual({ in: ["p9", "p10"] });
      expect(res.total).toBe(2);
      expect(res.products).toHaveLength(2);
    });

    it("skips the hydrating findMany call when no ids match", async () => {
      vi.mocked(db.$queryRaw)
        .mockResolvedValueOnce([{ total: 0 }] as never)
        .mockResolvedValueOnce([] as never);

      const res = await getCatalogPage({ q: "zzz-no-match", onlyInStock: true });

      expect(db.product.findMany).not.toHaveBeenCalled();
      expect(res.total).toBe(0);
      expect(res.products).toEqual([]);
    });

    it("falls back to the general (capped) path when q is combined with a filter the fast path doesn't cover", async () => {
      vi.mocked(db.$queryRaw).mockResolvedValue([{ id: "p1" }] as never);
      vi.mocked(db.product.findMany).mockResolvedValue([] as never);
      vi.mocked(db.product.count).mockResolvedValue(0 as never);

      await getCatalogPage({ q: "surgeon", onlyInStock: true, genreId: "techno" });

      // Only one $queryRaw call (searchProductIds) — not the fast path's two.
      expect(db.$queryRaw).toHaveBeenCalledTimes(1);
      expect(db.product.count).toHaveBeenCalledTimes(1);
      const where = (
        vi.mocked(db.product.findMany).mock.calls[0][0] as {
          where: { id?: { in: string[] } };
        }
      ).where;
      expect(where.id).toEqual({ in: ["p1"] });
    });
  });
});

describe("getArtistCatalogPage", () => {
  beforeEach(() => vi.clearAllMocks());

  it("combines the real join-table link with a contents-text match, counts and pages via SQL, then hydrates only the bounded page of ids", async () => {
    vi.mocked(db.$queryRaw)
      .mockResolvedValueOnce([{ total: 2 }] as never)
      .mockResolvedValueOnce([{ id: "p1" }, { id: "p2" }] as never);
    vi.mocked(db.product.findMany).mockResolvedValue([{ id: "p1" }, { id: "p2" }] as never);

    const res = await getArtistCatalogPage("artist-1", "JEFF MILLS", {});

    expect(db.$queryRaw).toHaveBeenCalledTimes(2);
    const countArg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as {
      text: string;
      values: unknown[];
    };
    expect(countArg.text).toContain('"ProductArtist"');
    expect(countArg.text).toContain("unnest(string_to_array");
    expect(countArg.text).toContain("trim(raw_entry)");
    expect(countArg.values).toContain("artist-1");
    expect(countArg.values).toContain("JEFF MILLS");

    const idPageArg = vi.mocked(db.$queryRaw).mock.calls[1][0] as unknown as { text: string };
    expect(idPageArg.text.toUpperCase()).toContain("LIMIT");
    expect(idPageArg.text.toUpperCase()).toContain("OFFSET");

    expect(res.total).toBe(2);
    expect(res.products).toHaveLength(2);
  });

  it("hydrates exactly the bounded page of ids, in the requested order, with the catalog include", async () => {
    vi.mocked(db.$queryRaw)
      .mockResolvedValueOnce([{ total: 2 }] as never)
      .mockResolvedValueOnce([{ id: "p1" }, { id: "p2" }] as never);
    vi.mocked(db.product.findMany).mockResolvedValue([] as never);

    await getArtistCatalogPage("artist-1", "JEFF MILLS", {});

    expect(db.product.findMany).toHaveBeenCalledWith({
      where: { id: { in: ["p1", "p2"] } },
      orderBy: { createdAt: "desc" },
      include: CATALOG_INCLUDE,
    });
  });

  it("orders both the SQL id page and the hydrating findMany ascending when asked, descending by default", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValueOnce([{ total: 0 }] as never).mockResolvedValue([] as never);
    await getArtistCatalogPage("artist-1", "JEFF MILLS", {});
    const defaultIdArg = vi.mocked(db.$queryRaw).mock.calls[1][0] as unknown as { text: string };
    expect(defaultIdArg.text.toUpperCase()).toContain("DESC");
    expect(defaultIdArg.text.toUpperCase()).not.toContain("ASC");

    vi.clearAllMocks();
    vi.mocked(db.$queryRaw).mockResolvedValueOnce([{ total: 0 }] as never).mockResolvedValue([] as never);

    await getArtistCatalogPage("artist-1", "JEFF MILLS", { order: "asc" });

    const idArg = vi.mocked(db.$queryRaw).mock.calls[1][0] as unknown as { text: string };
    expect(idArg.text.toUpperCase()).toContain("ASC");
    expect(idArg.text.toUpperCase()).not.toContain("DESC");

    vi.clearAllMocks();
    vi.mocked(db.$queryRaw)
      .mockResolvedValueOnce([{ total: 1 }] as never)
      .mockResolvedValueOnce([{ id: "p1" }] as never);
    vi.mocked(db.product.findMany).mockResolvedValue([] as never);
    await getArtistCatalogPage("artist-1", "JEFF MILLS", { order: "asc" });
    expect(db.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { createdAt: "asc" } }),
    );
  });

  it("adds the in-stock filter to both SQL queries only when onlyInStock is set", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValueOnce([{ total: 0 }] as never).mockResolvedValue([] as never);

    await getArtistCatalogPage("artist-1", "JEFF MILLS", { onlyInStock: true });
    let [countArg, idArg] = vi.mocked(db.$queryRaw).mock.calls.map(
      (c) => c[0] as unknown as { text: string },
    );
    expect(countArg.text).toContain('"inStock"');
    expect(idArg.text).toContain('"inStock"');

    vi.clearAllMocks();
    vi.mocked(db.$queryRaw).mockResolvedValueOnce([{ total: 0 }] as never).mockResolvedValue([] as never);
    await getArtistCatalogPage("artist-1", "JEFF MILLS", {});
    [countArg, idArg] = vi.mocked(db.$queryRaw).mock.calls.map(
      (c) => c[0] as unknown as { text: string },
    );
    expect(countArg.text).not.toContain('"inStock"');
    expect(idArg.text).not.toContain('"inStock"');
  });

  it("skips the hydrating findMany call when no ids match", async () => {
    vi.mocked(db.$queryRaw)
      .mockResolvedValueOnce([{ total: 0 }] as never)
      .mockResolvedValueOnce([] as never);

    const res = await getArtistCatalogPage("artist-1", "JEFF MILLS", {});

    expect(db.product.findMany).not.toHaveBeenCalled();
    expect(res.total).toBe(0);
    expect(res.products).toEqual([]);
  });

  it("compares the contents entry with exact equality, never ILIKE/LIKE — whole-entry match only", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValueOnce([{ total: 0 }] as never).mockResolvedValue([] as never);
    await getArtistCatalogPage("artist-1", "JEFF MILLS", {});
    const idArg = vi.mocked(db.$queryRaw).mock.calls[1][0] as unknown as { text: string };
    expect(idArg.text.toUpperCase()).not.toContain("ILIKE");
    expect(idArg.text.toUpperCase()).not.toContain(" LIKE ");
  });

  it("strips exactly one trailing period via an escaped regex, not an unescaped one that would eat the last character of any name (regression)", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValueOnce([{ total: 0 }] as never).mockResolvedValue([] as never);
    await getArtistCatalogPage("artist-1", "JEFF MILLS", {});
    const idArg = vi.mocked(db.$queryRaw).mock.calls[1][0] as unknown as { text: string };
    // A literal backslash-dot-dollar: in Postgres regex this matches "a
    // trailing period", not "any trailing character" — an unescaped '.$'
    // would silently truncate the last real letter of every name instead.
    expect(idArg.text).toContain("\\.$");
  });
});

describe("splitContentsEntries", () => {
  it("splits on commas, trims whitespace, and drops blank entries", () => {
    expect(splitContentsEntries("Surgeon, Regis,  Author, The Envoy,")).toEqual([
      "Surgeon",
      "Regis",
      "Author",
      "The Envoy",
    ]);
  });

  it("does not split a single entry that itself contains & or VS", () => {
    expect(splitContentsEntries("DJ OPTIV & RYME TYME, JEFF MILLS.")).toEqual([
      "DJ OPTIV & RYME TYME",
      "JEFF MILLS.",
    ]);
  });
});

describe("resolveContentsArtistLinks", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns an empty map without querying when there are no entries", async () => {
    const result = await resolveContentsArtistLinks([]);
    expect(result).toEqual(new Map());
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it("matches an entry carrying a trailing period to an artist whose stored name has none (the TERO. case)", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([
      { entry: "TERO.", id: "artist-tero", name: "TERO" },
    ] as never);

    const result = await resolveContentsArtistLinks(["TERO."]);

    expect(result.get("TERO.")).toEqual({ id: "artist-tero", name: "TERO" });
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as { text: string };
    expect(arg.text).toContain("\\.$");
  });

  it("matches an entry to an artist whose name itself contains internal periods (V.U.L.V.A.)", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([
      { entry: "V.U.L.V.A.", id: "artist-vulva", name: "V.U.L.V.A." },
    ] as never);

    const result = await resolveContentsArtistLinks(["V.U.L.V.A."]);

    expect(result.get("V.U.L.V.A.")).toEqual({ id: "artist-vulva", name: "V.U.L.V.A." });
  });

  it("resolves deterministically (lowest id) when two artists could normalize to the same entry", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([] as never);
    await resolveContentsArtistLinks(["TERO."]);
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as { text: string };
    expect(arg.text).toContain("DISTINCT ON (e.entry)");
    expect(arg.text).toContain("ORDER BY e.entry, a.id");
  });

  it("joins on the artist's own name against the entry, not some other column", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([] as never);
    await resolveContentsArtistLinks(["TERO."]);
    const arg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as { text: string };
    // "a.name" and "e.entry" each appear once in the SELECT/ORDER BY list
    // already — a second occurrence of each proves the JOIN condition
    // itself compares them, not some other (or no) column.
    expect(arg.text.match(/a\.name/g)).toHaveLength(2);
    expect(arg.text.match(/e\.entry/g)).toHaveLength(4);
  });
});

describe("resolveContentsArtistLinksForProducts", () => {
  beforeEach(() => vi.clearAllMocks());

  it("collects distinct contents entries from only the given Various-Artists products", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([] as never);

    await resolveContentsArtistLinksForProducts([
      { isVariousArtists: true, contents: "Surgeon, Jeff Mills." },
      { isVariousArtists: true, contents: "Surgeon, Regis." },
      { isVariousArtists: false, contents: null },
    ]);

    const entriesArg = vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as {
      values: unknown[];
    };
    const entries = entriesArg.values.flat() as string[];
    expect(entries).toContain("Surgeon");
    expect(entries).toContain("Jeff Mills.");
    expect(entries).toContain("Regis.");
    expect(entries.filter((e) => e === "Surgeon")).toHaveLength(1);
  });

  it("skips products with no contents and queries nothing when none have any", async () => {
    await resolveContentsArtistLinksForProducts([{ isVariousArtists: false, contents: null }]);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  // Each of these is excluded for a different, single reason — a non-VA
  // product with contents set, and a VA product with contents unset —
  // proving both conditions are checked independently (an `&&` in place
  // of the real `||` would wrongly include either one).
  it("skips a non-VA product even if contents happens to be set, and a VA product even if contents is unset", async () => {
    await resolveContentsArtistLinksForProducts([
      { isVariousArtists: false, contents: "Surgeon, Jeff Mills." },
      { isVariousArtists: true, contents: null },
    ]);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
});

describe("getLatestProducts", () => {
  it("queries all products newest-first, limited to the given count, by default", async () => {
    vi.mocked(db.product.findMany).mockResolvedValue([] as never);
    await getLatestProducts(100);
    expect(db.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {},
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    );
  });

  it("limits to in-stock products when onlyInStock is true", async () => {
    vi.mocked(db.product.findMany).mockResolvedValue([] as never);
    await getLatestProducts(100, true);
    expect(db.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { inStock: true } }),
    );
  });

  it("passes sort/order through to buildCatalogOrderBy", async () => {
    vi.mocked(db.product.findMany).mockResolvedValue([] as never);
    await getLatestProducts(100, true, "title", "desc");
    expect(db.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { title: "desc" } }),
    );
  });

  it("defaults to 100 when no limit is given", async () => {
    vi.mocked(db.product.findMany).mockResolvedValue([] as never);
    await getLatestProducts();
    expect(db.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100 }),
    );
  });
});

// The shop week runs Monday 00:00 – Sunday 24:00 in Europe/Amsterdam. All
// boundary instants below are expressed in UTC (CEST = UTC+2 in July,
// CET = UTC+1 in January).
describe("weekRange (shop-timezone Mon–Sun weeks)", () => {
  // Wednesday 15 July 2026, 12:00 in Amsterdam.
  const WED = new Date("2026-07-15T10:00:00Z");

  it("brackets the current week from Monday 00:00 shop time", () => {
    const { start, end } = weekRange(0, WED);
    // Monday 13 July 00:00 CEST = Sunday 12 July 22:00 UTC.
    expect(start.toISOString()).toBe("2026-07-12T22:00:00.000Z");
    expect(end.toISOString()).toBe("2026-07-19T22:00:00.000Z");
  });

  it("offsets whole weeks for last week", () => {
    const { start, end } = weekRange(-1, WED);
    expect(start.toISOString()).toBe("2026-07-05T22:00:00.000Z");
    expect(end.toISOString()).toBe("2026-07-12T22:00:00.000Z");
  });

  it("Monday midnight itself belongs to the new week", () => {
    // Exactly Monday 13 July 00:00 CEST.
    const mondayMidnight = new Date("2026-07-12T22:00:00Z");
    const { start } = weekRange(0, mondayMidnight);
    expect(start.toISOString()).toBe("2026-07-12T22:00:00.000Z");
    // One millisecond earlier is still Sunday of the previous week.
    const justBefore = new Date("2026-07-12T21:59:59.999Z");
    expect(weekRange(0, justBefore).start.toISOString()).toBe(
      "2026-07-05T22:00:00.000Z",
    );
  });

  it("handles Sunday correctly (last day of the week, not the first)", () => {
    // Sunday 19 July 2026, 23:30 in Amsterdam.
    const sundayNight = new Date("2026-07-19T21:30:00Z");
    const { start } = weekRange(0, sundayNight);
    expect(start.toISOString()).toBe("2026-07-12T22:00:00.000Z");
  });

  it("uses the winter offset outside DST", () => {
    // Wednesday 14 January 2026, 12:00 CET (UTC+1).
    const winter = new Date("2026-01-14T11:00:00Z");
    const { start, end } = weekRange(0, winter);
    // Monday 12 Jan 00:00 CET = Sunday 11 Jan 23:00 UTC.
    expect(start.toISOString()).toBe("2026-01-11T23:00:00.000Z");
    expect(end.toISOString()).toBe("2026-01-18T23:00:00.000Z");
  });
});

describe("shopDayRange (inclusive shop-local date range)", () => {
  it("brackets from-midnight to the day after to-midnight, shop time", () => {
    const range = shopDayRange("2026-07-13", "2026-07-15");
    expect(range).not.toBeNull();
    // 13 Jul 00:00 CEST = 12 Jul 22:00Z; end is exclusive: 16 Jul 00:00 CEST.
    expect(range!.start.toISOString()).toBe("2026-07-12T22:00:00.000Z");
    expect(range!.end.toISOString()).toBe("2026-07-15T22:00:00.000Z");
  });

  it("supports a single-day range (from == to)", () => {
    const range = shopDayRange("2026-07-13", "2026-07-13");
    expect(range!.start.toISOString()).toBe("2026-07-12T22:00:00.000Z");
    expect(range!.end.toISOString()).toBe("2026-07-13T22:00:00.000Z");
  });

  it("uses the winter offset outside DST", () => {
    const range = shopDayRange("2026-01-12", "2026-01-12");
    expect(range!.start.toISOString()).toBe("2026-01-11T23:00:00.000Z");
  });

  it("rejects malformed dates and reversed ranges", () => {
    expect(shopDayRange("2026-7-3", "2026-07-15")).toBeNull();
    expect(shopDayRange("nope", "2026-07-15")).toBeNull();
    expect(shopDayRange("2026-07-15", "2026-07-13")).toBeNull();
  });
});

describe("shopDateISO", () => {
  it("formats an instant as its shop-local calendar date", () => {
    // 22:30Z on 12 July is already 13 July in Amsterdam (CEST).
    expect(shopDateISO(new Date("2026-07-12T22:30:00Z"))).toBe("2026-07-13");
    expect(shopDateISO(new Date("2026-01-11T23:30:00Z"))).toBe("2026-01-12");
  });
});

describe("shopMonthRange", () => {
  it("returns the shop-local midnight boundaries of the given month", () => {
    const range = shopMonthRange("2026-08");
    expect(range).not.toBeNull();
    // Aug 1 2026 00:00 Europe/Amsterdam (CEST, UTC+2) = 2026-07-31T22:00:00Z
    expect(range?.start.toISOString()).toBe("2026-07-31T22:00:00.000Z");
    // Sep 1 2026 00:00 CEST = 2026-08-31T22:00:00Z
    expect(range?.end.toISOString()).toBe("2026-08-31T22:00:00.000Z");
  });

  it("rolls over into January of the next year", () => {
    const range = shopMonthRange("2026-12");
    expect(range).not.toBeNull();
    expect(range?.end.toISOString()).toBe("2026-12-31T23:00:00.000Z"); // Jan 1 2027 CET (UTC+1)
  });

  it("returns null for a malformed month", () => {
    expect(shopMonthRange("2026-8")).toBeNull();
    expect(shopMonthRange("not-a-month")).toBeNull();
    expect(shopMonthRange("2026-13")).toBeNull();
  });
});

describe("shopMonthISO", () => {
  it("formats a date as its shop-local YYYY-MM", () => {
    expect(shopMonthISO(new Date("2026-08-03T10:00:00Z"))).toBe("2026-08");
  });
});

describe("shopDisplayDate", () => {
  it("formats an instant as its shop-local calendar date, not the server/UTC date", () => {
    // 23:30Z on Jan 1 is already Jan 2 in Amsterdam (CET, UTC+1).
    expect(shopDisplayDate(new Date("2026-01-01T23:30:00Z"), "EN")).toBe("1/2/2026");
  });

  it("formats in Dutch when the admin's locale is NL", () => {
    expect(shopDisplayDate(new Date("2026-01-01T23:30:00Z"), "NL")).toBe("2-1-2026");
  });
});

describe("shopDisplayTime", () => {
  it("formats an instant as its shop-local time, not the server/UTC time", () => {
    // 23:30Z is 00:30 the next day in Amsterdam (CET, UTC+1).
    expect(shopDisplayTime(new Date("2026-01-01T23:30:00Z"), "EN")).toBe("12:30 AM");
  });

  it("formats in Dutch (24-hour) when the admin's locale is NL", () => {
    expect(shopDisplayTime(new Date("2026-01-01T23:30:00Z"), "NL")).toBe("0:30");
  });
});

describe("shiftMonth", () => {
  it("moves forward and backward within a year", () => {
    expect(shiftMonth("2026-08", 1)).toBe("2026-09");
    expect(shiftMonth("2026-08", -1)).toBe("2026-07");
  });

  it("rolls over a year boundary in both directions", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });
});

describe("isRestock", () => {
  const base = new Date("2026-07-01T10:00:00.000Z");

  it("true when updated well after creation with stock remaining", () => {
    expect(
      isRestock({
        createdAt: base,
        updatedAt: new Date("2026-07-10T10:00:00Z"),
        quantity: 2,
      }),
    ).toBe(true);
  });

  it("false for a fresh product (create-time clock jitter)", () => {
    expect(
      isRestock({
        createdAt: base,
        updatedAt: new Date(base.getTime() + 150),
        quantity: 2,
      }),
    ).toBe(false);
  });

  it("false when out of stock regardless of timestamps", () => {
    expect(
      isRestock({
        createdAt: base,
        updatedAt: new Date("2026-07-10T10:00:00Z"),
        quantity: 0,
      }),
    ).toBe(false);
  });
});

describe("composeProductDescription", () => {
  const base = {
    productArtists: [
      { position: 0, artist: { name: "Vril" } },
    ],
    title: "Torus",
    productType: { name: "LP" },
    label: { name: "Zulema Records" },
  };

  it("uses the product's own description when present", () => {
    expect(
      composeProductDescription({ ...base, description: "Hypnotic dub-techno LP." }),
    ).toBe("Hypnotic dub-techno LP.");
  });

  it("falls back to a composed description when there is none", () => {
    expect(composeProductDescription({ ...base, description: null })).toBe(
      "Vril — Torus (LP) on Zulema Records.",
    );
  });

  it("joins multiple artists in the composed fallback", () => {
    expect(
      composeProductDescription({
        ...base,
        productArtists: [
          { position: 0, artist: { name: "Jeff Mills" } },
          { position: 1, artist: { name: "Surgeon" } },
        ],
        description: null,
      }),
    ).toBe("Jeff Mills / Surgeon — Torus (LP) on Zulema Records.");
  });
});

describe("property", () => {
  it("buildCatalogWhere never throws for any genre name string", () => {
    fc.assert(
      fc.property(fc.string(), (genreId) => {
        expect(() => buildCatalogWhere({ genreId })).not.toThrow();
      }),
    );
  });

  it("pageToSkip is always >= 0 for any page number >= 1", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1 }), (page) => {
        expect(pageToSkip(page)).toBeGreaterThanOrEqual(0);
      }),
    );
  });

  it("buildCatalogOrderBy always returns a non-empty array or non-empty object", () => {
    // Not literally "always a non-empty array" — only sort === "artist"
    // returns an array (lib/catalog.ts:79-81); "label"/"date"/default and
    // any unrecognized sort value return a single plain object instead.
    // sort/order are fuzzed with arbitrary strings too, not just the
    // recognized values — real callers pass the raw ?sort=/?order= URL
    // query params, so the switch's default branch (garbage input) needs
    // covering, not just the 3 recognized values plus undefined.
    fc.assert(
      fc.property(
        fc.oneof(fc.constantFrom("artist", "label", "date", undefined), fc.string()),
        fc.oneof(fc.constantFrom("asc", "desc", undefined), fc.string()),
        (sort, order) => {
          const result = buildCatalogOrderBy(sort, order);
          const nonEmpty = Array.isArray(result)
            ? result.length > 0
            : Object.keys(result).length > 0;
          expect(nonEmpty).toBe(true);
        },
      ),
    );
  });
});
