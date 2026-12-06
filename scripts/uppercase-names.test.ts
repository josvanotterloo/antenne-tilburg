// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { Prisma } from "@prisma/client";

import { runUppercaseNames, type UppercaseNamesDelegate, type UppercaseNamesTx } from "./uppercase-names";
import { BATCH_SIZE, type ArtistRow } from "@/lib/uppercase-names";

// A standalone check mirroring what scripts/verify-scale.ts and this file's
// own assertions require of every product.findMany call: an explicit
// `where` (even `{}`), and no relation sub-select/include nesting its own
// `where` — the exact shape that caused the real P2035 crash (an
// unfiltered top-level findMany with a filtered to-many relation).
function assertNoNestedRelationFilter(args: { where?: unknown; select?: Record<string, unknown>; include?: Record<string, unknown> }) {
  if (!("where" in args)) {
    throw new Error("product.findMany must pass an explicit `where` (even {})");
  }
  const check = (obj: Record<string, unknown> | undefined) => {
    if (!obj) return;
    for (const value of Object.values(obj)) {
      if (value && typeof value === "object" && "where" in value) {
        throw new Error("product.findMany must not nest a `where` inside a relation select/include");
      }
    }
  };
  check(args.select);
  check(args.include);
}

describe("assertNoNestedRelationFilter (the shape guard)", () => {
  it("flags a call with no explicit where at all", () => {
    const noWhereCall = {
      select: {
        id: true,
        primaryArtistName: true,
        productArtists: { where: { position: 0 }, select: { artistId: true } },
      },
    };
    expect(() => assertNoNestedRelationFilter(noWhereCall)).toThrow(/explicit `where`/);
  });

  it("flags the exact shape that caused the original P2035 crash (nested relation where)", () => {
    const crashingCall = {
      where: {},
      select: {
        id: true,
        primaryArtistName: true,
        productArtists: { where: { position: 0 }, select: { artistId: true } },
      },
    };
    expect(() => assertNoNestedRelationFilter(crashingCall)).toThrow(/nest/);
  });

  it("flags a nested relation where even when a top-level where is present", () => {
    const badCall = {
      where: {},
      select: { productArtists: { where: { position: 0 } } },
    };
    expect(() => assertNoNestedRelationFilter(badCall)).toThrow(/nest/);
  });

  it("passes a flat select with an explicit where and no nested relation filter", () => {
    const goodCall = { where: {}, select: { id: true, catalogNumber: true, contents: true } };
    expect(() => assertNoNestedRelationFilter(goodCall)).not.toThrow();
  });
});

function buildFakeArtists(count: number): ArtistRow[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `a${i}`,
    name: `artist ${i}`,
    normalizedName: `artist ${i}`,
  }));
}

function buildFakeProducts(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `p${i}`,
    catalogNumber: `cat-${i}`,
    contents: `contents ${i}`,
  }));
}

function createFakeDelegate(artistCount: number, productCount: number) {
  const artists = buildFakeArtists(artistCount);
  const products = buildFakeProducts(productCount);

  const artistFindMany = vi.fn(async () => artists);
  const productArtistGroupBy = vi.fn(async () => [] as { artistId: string; _count: { artistId: number } }[]);
  // One fabricated position-0 link per renamed artist, so Step 4's
  // downstream chunked product.findMany({where:{id:{in:...}}}) is actually
  // exercised too, not just left empty.
  const productArtistFindMany = vi.fn(
    async (args: { where: { artistId: { in: string[] } } }) =>
      args.where.artistId.in.map((artistId, idx) => ({ productId: `rp-${artistId}-${idx}`, artistId })),
  );
  const productFindMany = vi.fn(async (args: { where: Record<string, unknown> }) => {
    assertNoNestedRelationFilter(args);
    if ("id" in args.where) {
      const ids = (args.where as { id: { in: string[] } }).id.in;
      return ids.map((id) => ({ id, primaryArtistName: "whatever" }));
    }
    return products;
  });

  const txArtistDelete = vi.fn(async () => undefined);
  // Returns 1 (a stand-in "affected row" count) regardless of batch size —
  // tests that care about the real per-row param shape inspect the call
  // ARGUMENT (call[0], what was passed to $executeRaw), not this return
  // value, which only needs to be a plausible number for RunSummary math.
  const txExecuteRaw = vi.fn(async (query: Prisma.Sql) => (query.values.length > 0 ? 1 : 0));
  const tx: UppercaseNamesTx = {
    artist: { delete: txArtistDelete },
    $executeRaw: txExecuteRaw,
  };
  const transaction = vi.fn((fn: (tx: UppercaseNamesTx) => Promise<unknown>) => fn(tx));

  const delegate: UppercaseNamesDelegate = {
    artist: { findMany: artistFindMany },
    productArtist: { findMany: productArtistFindMany, groupBy: productArtistGroupBy },
    product: { findMany: productFindMany },
    $transaction: transaction as unknown as UppercaseNamesDelegate["$transaction"],
  };

  return {
    delegate,
    artistFindMany,
    productArtistFindMany,
    productFindMany,
    txArtistDelete,
    txExecuteRaw,
    transaction,
  };
}

describe("runUppercaseNames — regression shape guard against the P2035 bug class", () => {
  it("never issues an IN-list or a raw-SQL VALUES list larger than BATCH_SIZE*2, even at 60,000+ rows", async () => {
    // 60,000 artists, all needing uppercasing (no collisions) and 60,000
    // products needing catalogNumber/contents updates — large enough that
    // the *old* unchunked Step 4 query would have exceeded Postgres's
    // 32,767 bind-variable limit, so this fails against a reverted fix.
    const { delegate, productArtistFindMany, productFindMany, txExecuteRaw } = createFakeDelegate(60_000, 60_000);

    await runUppercaseNames(delegate, "postgresql://user@localhost:5432/scale_test_scratch", {
      apply: true,
      confirmDb: "scale_test_scratch",
    });

    expect(productArtistFindMany.mock.calls.length).toBeGreaterThan(1); // actually chunked, not one call
    for (const call of productArtistFindMany.mock.calls) {
      expect(call[0].where.artistId.in.length).toBeLessThanOrEqual(BATCH_SIZE * 2);
    }

    for (const call of productFindMany.mock.calls) {
      const where = call[0].where as { id?: { in: string[] } };
      if (where.id) {
        expect(where.id.in.length).toBeLessThanOrEqual(BATCH_SIZE * 2);
      }
    }

    expect(txExecuteRaw.mock.calls.length).toBeGreaterThan(1); // chunked into several statements
    for (const call of txExecuteRaw.mock.calls) {
      const sql = call[0] as Prisma.Sql;
      // Artist-rename VALUES tuples carry 4 columns (id, old_name, new_name,
      // normalizedName); every other raw-SQL call carries 3 (id, old_value,
      // new_value) — BATCH_SIZE*4 is the true worst case.
      expect(sql.values.length).toBeLessThanOrEqual(BATCH_SIZE * 4);
    }
  });

  it("never calls product.findMany without an explicit where, or with a nested relation where", async () => {
    const { delegate, productFindMany } = createFakeDelegate(10, 10);
    await runUppercaseNames(delegate, "postgresql://user@localhost:5432/scale_test_scratch", {
      apply: false,
      confirmDb: null,
    });
    for (const call of productFindMany.mock.calls) {
      expect(() => assertNoNestedRelationFilter(call[0] as Record<string, unknown>)).not.toThrow();
    }
  });
});

describe("runUppercaseNames — --apply safety checks", () => {
  it("rejects --apply with a --confirm-db that doesn't match the connected database, without writing anything", async () => {
    const { delegate, transaction } = createFakeDelegate(0, 0);
    await expect(
      runUppercaseNames(delegate, "postgresql://user@localhost:5432/scale_test_scratch", {
        apply: true,
        confirmDb: "some_other_db",
      }),
    ).rejects.toThrow(/does not match the connected database/);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("rejects --apply with no --confirm-db at all, without writing anything", async () => {
    const { delegate, transaction } = createFakeDelegate(0, 0);
    await expect(
      runUppercaseNames(delegate, "postgresql://user@localhost:5432/scale_test_scratch", {
        apply: true,
        confirmDb: null,
      }),
    ).rejects.toThrow(/requires --confirm-db/);
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe("runUppercaseNames — RunSummary return value", () => {
  it("reports wrote:false and zero counts on a no-op dry run", async () => {
    const { delegate } = createFakeDelegate(0, 0);
    const summary = await runUppercaseNames(delegate, "postgresql://user@localhost:5432/x_test", {
      apply: false,
      confirmDb: null,
    });
    expect(summary).toEqual({
      wrote: false,
      statementCount: 0,
      vaDeleted: false,
      artistsRenamed: 0,
      collisionGroups: 0,
      catalogNumberUpdates: 0,
      contentsUpdates: 0,
      primaryArtistNameResyncs: 0,
      artistsRenamedSkipped: 0,
      primaryArtistNameResyncsSkipped: 0,
      catalogNumberUpdatesSkipped: 0,
      contentsUpdatesSkipped: 0,
    });
  });

  it("reports wrote:true and the real statement count on apply", async () => {
    const { delegate } = createFakeDelegate(1, 0);
    const summary = await runUppercaseNames(delegate, "postgresql://user@localhost:5432/x_test", {
      apply: true,
      confirmDb: "x_test",
    });
    expect(summary.wrote).toBe(true);
    expect(summary.artistsRenamed).toBe(1);
    expect(summary.artistsRenamedSkipped).toBe(0);
    // 1 chunked artist-rename statement + 1 chunked primaryArtistName resync statement.
    expect(summary.statementCount).toBe(2);
  });

  it("surfaces a row skipped (not silently dropped) when its value changed since the plan was read", async () => {
    // Two artists planned for rename, but the raw-SQL write's optimistic
    // -concurrency guard (WHERE a.name = v.old_name) only actually matches
    // one row — simulating the other having been edited by something else
    // between the plan read and this write. Postgres would report this as
    // 1 affected row for a chunk of 2 planned.
    const artists: ArtistRow[] = [
      { id: "a1", name: "jeff mills", normalizedName: "jeff mills" },
      { id: "a2", name: "mr fingers", normalizedName: "mr fingers" },
    ];
    const delegate: UppercaseNamesDelegate = {
      artist: { findMany: vi.fn(async () => artists) },
      productArtist: { findMany: vi.fn(async () => []), groupBy: vi.fn(async () => []) },
      product: { findMany: vi.fn(async () => []) },
      $transaction: vi.fn((fn: (tx: UppercaseNamesTx) => Promise<unknown>) =>
        fn({
          artist: { delete: vi.fn() },
          // 1 row actually affected, even though the batch planned 2.
          $executeRaw: vi.fn(async () => 1),
        }),
      ) as unknown as UppercaseNamesDelegate["$transaction"],
    };

    const summary = await runUppercaseNames(delegate, "postgresql://user@localhost:5432/x_test", {
      apply: true,
      confirmDb: "x_test",
    });

    expect(summary.artistsRenamed).toBe(1);
    expect(summary.artistsRenamedSkipped).toBe(1);
  });
});

describe("runUppercaseNames — Product.updatedAt is never bumped", () => {
  it("sets updatedAt on the Artist rename write, but never on any Product write (primaryArtistName resync, catalogNumber, contents)", async () => {
    // lib/catalog.ts's isRestock() treats `updatedAt - createdAt > 60s` as
    // "recently restocked" -- consumed by the public catalog API, the stock
    // listing/detail pages' restock badge, and the newsletter arrivals' " *"
    // marker. A pure case-normalization write must never look like a
    // restock, so none of the three Product writes may touch updatedAt.
    // Artist.updatedAt has no reader anywhere in this codebase (grepped,
    // not assumed), so bumping it there is harmless and matches what a
    // normal .update() call would have done. See docs/features/
    // uppercase-names.md's "Pre-merge review" section.
    const { delegate, txExecuteRaw } = createFakeDelegate(1, 1);
    await runUppercaseNames(delegate, "postgresql://user@localhost:5432/x_test", {
      apply: true,
      confirmDb: "x_test",
    });

    const calls = txExecuteRaw.mock.calls.map((c) => (c[0] as Prisma.Sql).strings.join(""));
    expect(calls.length).toBeGreaterThan(0);
    const artistCalls = calls.filter((sql) => sql.includes('UPDATE "Artist"'));
    const productCalls = calls.filter((sql) => sql.includes('UPDATE "Product"'));
    expect(artistCalls.length + productCalls.length).toBe(calls.length); // every call classified

    expect(artistCalls.length).toBeGreaterThan(0);
    for (const sql of artistCalls) {
      expect(sql).toContain('"updatedAt" = now()');
    }
    expect(productCalls.length).toBeGreaterThan(0);
    for (const sql of productCalls) {
      expect(sql).not.toContain("updatedAt");
    }
  });
});

describe("runUppercaseNames — collision reporting stays read-only, with link counts", () => {
  it("reports each colliding row's id, name, and real ProductArtist link count — never merges", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    const artists: ArtistRow[] = [
      { id: "a1", name: "Jeff Mills", normalizedName: "jeff mills" },
      { id: "a2", name: "JEFF MILLS", normalizedName: "jeff mills" },
    ];
    const txArtistDelete = vi.fn();
    const txExecuteRaw = vi.fn(async () => 0);
    const delegate: UppercaseNamesDelegate = {
      artist: { findMany: vi.fn(async () => artists) },
      productArtist: {
        findMany: vi.fn(async () => []),
        groupBy: vi.fn(async () => [
          { artistId: "a1", _count: { artistId: 3 } },
          { artistId: "a2", _count: { artistId: 7 } },
        ]),
      },
      product: { findMany: vi.fn(async () => []) },
      $transaction: vi.fn((fn: (tx: UppercaseNamesTx) => Promise<unknown>) =>
        fn({ artist: { delete: txArtistDelete }, $executeRaw: txExecuteRaw }),
      ) as unknown as UppercaseNamesDelegate["$transaction"],
    };

    await runUppercaseNames(delegate, "postgresql://user@localhost:5432/x_test", {
      apply: false,
      confirmDb: null,
    });

    const errorLines = errorSpy.mock.calls.map((c) => String(c[0]));
    expect(
      errorLines.some(
        (line) => line.includes('"Jeff Mills" (id a1, 3 links)') && line.includes('"JEFF MILLS" (id a2, 7 links)'),
      ),
    ).toBe(true);
    // Read-only: no write path exists for a collision, ever (and a dry run
    // never even opens the transaction).
    expect(txArtistDelete).not.toHaveBeenCalled();
    expect(txExecuteRaw).not.toHaveBeenCalled();

    vi.restoreAllMocks();
  });
});
