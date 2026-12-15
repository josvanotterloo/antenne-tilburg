// @vitest-environment node
import { loadFeature, describeFeature } from "@amiceli/vitest-cucumber";
import { vi, expect } from "vitest";
import { isWordStartMatch, rankOf } from "@/lib/word-start-search";

vi.mock("@/lib/api-auth", () => ({
  requireAdmin: vi.fn().mockResolvedValue(null),
  requireAdminUserId: vi.fn().mockResolvedValue({ userId: "u1" }),
}));

const { store } = vi.hoisted(() => ({
  store: new Map<string, Record<string, unknown>>(),
}));

vi.mock("@/lib/db", () => {
  let seq = 0;
  const ROW_RELATIONS = {
    label: { id: "l1", name: "Zulema Records" },
    productType: { id: "t1", name: "LP" },
  };
  const ARTISTS: Record<string, { id: string; name: string; _count: { productArtists: number } }> = {
    a1: { id: "a1", name: "Vril", _count: { productArtists: 0 } },
    wj1: { id: "wj1", name: "JEFF MILLS", _count: { productArtists: 0 } },
    wj2: { id: "wj2", name: "SURGEON & JEFF MILLS", _count: { productArtists: 0 } },
    wj3: { id: "wj3", name: "DSJEFF", _count: { productArtists: 0 } },
  };
  const GENRES: Record<string, { id: string; name: string }> = {
    g1: { id: "g1", name: "Techno" },
  };
  function resolveProductArtists(data: Record<string, unknown>) {
    const pa = data.productArtists as
      | { create?: { artistId: string; position: number }[] }
      | undefined;
    return (pa?.create ?? []).map(({ artistId, position }) => ({
      position,
      artistId,
      artist: ARTISTS[artistId],
    }));
  }
  function resolveProductGenres(data: Record<string, unknown>) {
    const pg = data.productGenres as
      | { create?: { genreId: string; position: number }[] }
      | undefined;
    return (pg?.create ?? []).map(({ genreId, position }) => ({
      position,
      genreId,
      genre: GENRES[genreId],
    }));
  }
  const db = {
    // Backs the word-start search scenario's real GET /api/admin/artists
    // route — a stand-in for the driver, not for the matching rule: it
    // recovers the per-word LIKE fragments searchIdsByWordStart actually
    // sent (each one is exactly "% <word>%") and filters/ranks with the
    // same production functions lib/word-start-search.test.ts proves,
    // rather than re-implementing matching by hand here.
    $queryRaw: vi.fn(async (sql: { values: unknown[] }) => {
      const words = sql.values
        .filter((v): v is string => typeof v === "string" && /^% .+%$/.test(v))
        .map((v) => v.slice(2, -1));
      if (words.length === 0) return [];
      const stripped = words.join("");
      return Object.values(ARTISTS)
        .filter((a) => isWordStartMatch(a.name, words, stripped))
        .sort((a, b) => {
          const diff = rankOf(a.name, stripped) - rankOf(b.name, stripped);
          return diff !== 0 ? diff : a.name.localeCompare(b.name);
        })
        .map((a) => ({ id: a.id }));
    }),
    artist: {
      findMany: vi.fn(
        async ({ where }: { where: { id: { in: string[] } } }) =>
          where.id.in.map((id) => ARTISTS[id]).filter(Boolean),
      ),
      // No duplicate by default — the forced-capitals scenario quick-adds a
      // fresh artist and must not trip the dedupe guard.
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: { name: string; normalizedName: string } }) => {
        const id = `a${++seq}`;
        const row = { id, name: data.name, _count: { productArtists: 0 } };
        ARTISTS[id] = row;
        return row;
      }),
    },
    genre: {
      findMany: vi.fn(
        async ({ where }: { where: { id: { in: string[] } } }) =>
          where.id.in.map((id) => GENRES[id]).filter(Boolean),
      ),
    },
    product: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const row = {
          id: `p${++seq}`,
          createdAt: now,
          updatedAt: now,
          ...data,
          ...ROW_RELATIONS,
          productArtists: resolveProductArtists(data),
          productGenres: resolveProductGenres(data),
        };
        store.set(row.id, row);
        return row;
      }),
      findMany: vi.fn(
        async ({ where }: { where?: { inStock?: boolean } } = {}) => {
          const rows = [...store.values()];
          return where?.inStock ? rows.filter((r) => r.inStock) : rows;
        },
      ),
      count: vi.fn(
        async ({ where }: { where?: { inStock?: boolean } } = {}) => {
          const rows = [...store.values()];
          return where?.inStock
            ? rows.filter((r) => r.inStock).length
            : rows.length;
        },
      ),
    },
    // Fake, threaded through the same in-memory `store` the product-create
    // route's real $transaction wraps — tx.product.create resolves through
    // the same mock as db.product.create.
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(db)),
  };
  return { db };
});

// Only the artists route's own POST wrapper needs this (the fuzzy "did you
// mean" hint) — not exercised by this feature's scenarios.
vi.mock("@/lib/artist-fuzzy-match", () => ({
  findSimilarArtists: vi.fn(async () => []),
}));

vi.mock("@/lib/stock", () => ({
  // Route-level fake, not a re-implementation of the real ledger engine —
  // that has its own full unit coverage in lib/stock.test.ts (Task 2). This
  // mutates the same in-memory `store` the catalog query reads from, so this
  // scenario proves the adjust route's wiring end-to-end (auth -> parse ->
  // engine call -> catalog visibility) without re-testing floor/clamp math.
  applyStockTransaction: vi.fn(
    async (_tx: unknown, input: { productId: string; requestedQuantity: number }) => {
      const row = store.get(input.productId);
      if (!row) return { ok: false, error: "Product not found" };
      const previousQuantity = (row.quantity as number) ?? 0;
      const newQuantity = Math.max(0, previousQuantity + input.requestedQuantity);
      row.quantity = newQuantity;
      row.inStock = newQuantity > 0;
      return {
        ok: true,
        transaction: { id: "t1" },
        quantity: newQuantity,
        appliedQuantity: newQuantity - previousQuantity,
      };
    },
  ),
}));

import { requireAdmin } from "@/lib/api-auth";
import { POST } from "@/app/api/admin/products/route";
import { POST as adjustProduct } from "@/app/api/admin/products/[id]/adjust/route";
import { POST as createArtist, GET as searchArtists } from "@/app/api/admin/artists/route";
import { GET } from "@/app/api/catalog/route";

const feature = await loadFeature("features/admin-product.feature");

const VALID_PRODUCT = {
  artistIds: ["a1"],
  title: "Torus",
  catalogNumber: "ZR-001",
  labelId: "l1",
  genreIds: ["g1"],
  productTypeId: "t1",
  condition: "NEW",
  price: "24.99",
  description: null,
};

describeFeature(feature, ({ Scenario, BeforeEachScenario }) => {
  BeforeEachScenario(() => {
    store.clear();
    vi.clearAllMocks();
  });

  Scenario(
    "Adding a new product with the default quantity is visible immediately",
    ({ Given, When, Then }) => {
      Given("an admin is logged in", async () => {
        expect(await requireAdmin()).toBeNull();
      });

      When("they submit a new product form with valid data", async () => {
        const res = await POST(
          new Request("http://localhost/api/admin/products", {
            method: "POST",
            body: JSON.stringify(VALID_PRODUCT),
          }),
        );
        expect(res.status).toBe(201);
      });

      Then("the product appears in the public catalog", async () => {
        const res = await GET(new Request("http://localhost/api/catalog"));
        const body = await res.json();
        expect(body.products).toHaveLength(1);
        expect(body.products[0].artists).toEqual([{ id: "a1", name: "Vril" }]);
        expect(body.products[0].title).toBe("Torus");
      });
    },
  );

  Scenario("Adding a new product with quantity 0 stays hidden", ({ Given, When, Then }) => {
    Given("an admin is logged in", async () => {
      expect(await requireAdmin()).toBeNull();
    });

    When("they submit a new product form with quantity 0", async () => {
      const res = await POST(
        new Request("http://localhost/api/admin/products", {
          method: "POST",
          body: JSON.stringify({ ...VALID_PRODUCT, quantity: 0 }),
        }),
      );
      expect(res.status).toBe(201);
    });

    Then("the product does not yet appear in the public catalog", async () => {
      const res = await GET(new Request("http://localhost/api/catalog"));
      const body = await res.json();
      expect(body.products).toHaveLength(0);
    });
  });

  Scenario("Adjusting a hidden product's stock upward makes it visible", ({ Given, When, Then }) => {
    let productId = "";

    Given("an admin is logged in", async () => {
      expect(await requireAdmin()).toBeNull();
    });

    When("they submit a new product form with quantity 0", async () => {
      const res = await POST(
        new Request("http://localhost/api/admin/products", {
          method: "POST",
          body: JSON.stringify({ ...VALID_PRODUCT, quantity: 0 }),
        }),
      );
      expect(res.status).toBe(201);
      const body = await res.json();
      productId = body.id;
    });

    When("they adjust its stock upward", async () => {
      const res = await adjustProduct(
        new Request(`http://localhost/api/admin/products/${productId}/adjust`, {
          method: "POST",
          body: JSON.stringify({ delta: 2, note: "opening stock" }),
        }),
        { params: Promise.resolve({ id: productId }) },
      );
      expect(res.status).toBe(200);
    });

    Then("the product appears in the public catalog", async () => {
      const res = await GET(new Request("http://localhost/api/catalog"));
      const body = await res.json();
      expect(body.products).toHaveLength(1);
      expect(body.products[0].artists).toEqual([{ id: "a1", name: "Vril" }]);
      expect(body.products[0].title).toBe("Torus");
    });
  });

  Scenario(
    "Forced capitals — a lowercase artist and catalogue number are stored and shown in capitals",
    ({ Given, When, Then }) => {
      let newArtistId = "";

      Given("an admin is logged in", async () => {
        expect(await requireAdmin()).toBeNull();
      });

      When("they quick-add a new artist with a lowercase name", async () => {
        const res = await createArtist(
          new Request("http://localhost/api/admin/artists", {
            method: "POST",
            body: JSON.stringify({ name: "jeff mills" }),
          }),
        );
        expect(res.status).toBe(201);
        const body = await res.json();
        // Forced to capitals on save (DJ DMDN requirement), by the route
        // itself — not re-applied here.
        expect(body.name).toBe("JEFF MILLS");
        newArtistId = body.id;
      });

      When("they submit a new product form with that artist and a lowercase catalogue number", async () => {
        const res = await POST(
          new Request("http://localhost/api/admin/products", {
            method: "POST",
            body: JSON.stringify({
              ...VALID_PRODUCT,
              artistIds: [newArtistId],
              catalogNumber: "zr-002",
            }),
          }),
        );
        expect(res.status).toBe(201);
      });

      Then("the catalog shows the artist name and catalogue number in capitals", async () => {
        const res = await GET(new Request("http://localhost/api/catalog"));
        const body = await res.json();
        expect(body.products).toHaveLength(1);
        expect(body.products[0].artists).toEqual([{ id: newArtistId, name: "JEFF MILLS" }]);
        expect(body.products[0].catalogNumber).toBe("ZR-002");
      });
    },
  );

  Scenario(
    "Searching Artiesten by a word-start fragment finds the right match, not a mid-word one",
    ({ Given, When, Then }) => {
      let names: string[] = [];

      Given("an admin is logged in", async () => {
        expect(await requireAdmin()).toBeNull();
      });

      When('they search Artiesten for "jeff"', async () => {
        const res = await searchArtists(new Request("http://localhost/api/admin/artists?q=jeff"));
        expect(res.status).toBe(200);
        names = (await res.json()).map((a: { name: string }) => a.name);
      });

      Then('the results include "JEFF MILLS" and "SURGEON & JEFF MILLS" but not "DSJEFF"', () => {
        expect(names).toEqual(expect.arrayContaining(["JEFF MILLS", "SURGEON & JEFF MILLS"]));
        expect(names).not.toContain("DSJEFF");
      });
    },
  );
});
