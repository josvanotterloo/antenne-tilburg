// @vitest-environment node
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";

vi.mock("@/lib/api-auth", () => ({
  requireAdmin: vi.fn().mockResolvedValue(null),
  requireAdminUserId: vi.fn().mockResolvedValue({ userId: "u1" }),
}));
vi.mock("@/lib/db", () => {
  const db = {
    product: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    artist: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
    genre: { findMany: vi.fn() },
    supplier: { findUnique: vi.fn() },
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(db)),
  };
  return { db };
});
vi.mock("@/lib/stock", () => ({ applyStockTransaction: vi.fn() }));

import { db } from "@/lib/db";
import { GET, POST } from "@/app/api/admin/products/route";
import {
  GET as GET_ONE,
  PATCH,
  DELETE,
} from "@/app/api/admin/products/[id]/route";
import { requireAdmin, requireAdminUserId } from "@/lib/api-auth";
import { applyStockTransaction } from "@/lib/stock";
import {
  DANGLING_PRODUCT_REFERENCE_ERROR,
  DANGLING_SUPPLIER_REFERENCE_ERROR,
  INACTIVE_SUPPLIER_REFERENCE_ERROR,
} from "@/lib/product-errors";

const product = db.product as unknown as {
  findMany: Mock;
  findUnique: Mock;
  create: Mock;
  update: Mock;
  delete: Mock;
};
const artist = db.artist as unknown as { findMany: Mock; findFirst: Mock; create: Mock };
const genre = db.genre as unknown as { findMany: Mock };
const supplier = db.supplier as unknown as { findUnique: Mock };
const mockRequireAdmin = vi.mocked(requireAdmin);
const mockRequireAdminUserId = vi.mocked(requireAdminUserId);
const mockApply = applyStockTransaction as unknown as Mock;

const ROW = {
  id: "p1",
  primaryArtistName: "Vril",
  productArtists: [
    { position: 0, artistId: "a1", artist: { id: "a1", name: "Vril" } },
  ],
  title: "Torus",
  catalogNumber: "ZR-001",
  condition: "NEW",
  price: "24.99",
  quantity: 2,
  inStock: true,
  label: { id: "l1", name: "Zulema Records" },
  productGenres: [
    { position: 0, genreId: "g1", genre: { id: "g1", name: "Techno" } },
  ],
  productType: { id: "t1", name: "LP" },
};

const validBody = {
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

function jsonReq(method: string, body: unknown) {
  return new Request("http://test/api/admin/products", {
    method,
    headers: { "content-type": "application/json" },
    // GET/HEAD requests cannot carry a body; only attach one when provided.
    ...(body === null ? {} : { body: JSON.stringify(body) }),
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireAdmin.mockResolvedValue(null);
  mockRequireAdminUserId.mockResolvedValue({ userId: "u1" });
  // Discriminates by the `where` shape, not a blanket return: resolveArtists'
  // by-id lookup and resolveVariousArtists' normalizedName-candidate lookup
  // both go through this same mocked findMany. A blanket mock would answer
  // the VA lookup with the unrelated "Vril" fixture, silently making a VA
  // product link to the wrong artist in any test that forgets to override
  // this — same mistake `/code-review` caught once already here.
  artist.findMany.mockImplementation(
    async ({ where }: { where?: { id?: { in: string[] }; normalizedName?: string } }) =>
      where?.id ? [{ id: "a1", name: "Vril" }] : [],
  );
  artist.findFirst.mockResolvedValue(null); // no existing VA entity by default
  artist.create.mockResolvedValue({ id: "va1", name: "VARIOUS ARTISTS" });
  genre.findMany.mockResolvedValue([{ id: "g1", name: "Techno" }]);
  // Default create requests have no explicit quantity, so parseProductInput
  // defaults to 1 — every existing POST test below implicitly exercises the
  // initial-stock-transaction wiring unless it overrides this.
  mockApply.mockResolvedValue({ ok: true, quantity: 1, appliedQuantity: 1 });
});

describe("GET /api/admin/products", () => {
  it("returns products with relations included", async () => {
    product.findMany.mockResolvedValue([ROW]);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([ROW]);
    expect(product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          label: true,
          productType: true,
          productGenres: expect.objectContaining({ include: { genre: true } }),
        }),
      }),
    );
  });
});

describe("POST /api/admin/products", () => {
  it("creates a product from valid input (201) with relation connects", async () => {
    product.create.mockResolvedValue(ROW);
    const res = await POST(jsonReq("POST", validBody));
    expect(res.status).toBe(201);
    expect(product.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        primaryArtistName: "Vril",
        productArtists: { create: [{ artistId: "a1", position: 0 }] },
        productGenres: { create: [{ genreId: "g1", position: 0 }] },
        title: "Torus",
        condition: "NEW",
        price: "24.99",
        label: { connect: { id: "l1" } },
        productType: { connect: { id: "t1" } },
      }),
    });
  });

  it("returns 400 when the primary artist no longer exists", async () => {
    artist.findMany.mockResolvedValue([]);
    const res = await POST(jsonReq("POST", validBody));
    expect(res.status).toBe(400);
    expect(product.create).not.toHaveBeenCalled();
  });

  it("returns 400 when a non-primary artist no longer exists (not just the primary)", async () => {
    // The exact gap the review found: only artistIds[0] used to be checked,
    // so a missing second artist hit an unhandled FK violation instead.
    artist.findMany.mockResolvedValue([{ id: "a1", name: "Vril" }]);
    const res = await POST(
      jsonReq("POST", { ...validBody, artistIds: ["a1", "a2"] }),
    );
    expect(res.status).toBe(400);
    expect(product.create).not.toHaveBeenCalled();
  });

  it("returns 400 when the primary genre no longer exists", async () => {
    genre.findMany.mockResolvedValue([]);
    const res = await POST(jsonReq("POST", validBody));
    expect(res.status).toBe(400);
    expect(product.create).not.toHaveBeenCalled();
  });

  it("returns 400 when a non-primary genre no longer exists (not just the primary)", async () => {
    genre.findMany.mockResolvedValue([{ id: "g1", name: "Techno" }]);
    const res = await POST(
      jsonReq("POST", { ...validBody, genreIds: ["g1", "g2"] }),
    );
    expect(res.status).toBe(400);
    expect(product.create).not.toHaveBeenCalled();
  });

  it("creates ordered ProductGenre links for multiple genres", async () => {
    genre.findMany.mockResolvedValue([
      { id: "g1", name: "Techno" },
      { id: "g2", name: "House" },
    ]);
    product.create.mockResolvedValue(ROW);
    const res = await POST(
      jsonReq("POST", { ...validBody, genreIds: ["g1", "g2"] }),
    );
    expect(res.status).toBe(201);
    expect(product.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        productGenres: {
          create: [
            { genreId: "g1", position: 0 },
            { genreId: "g2", position: 1 },
          ],
        },
      }),
    });
  });

  it("rejects invalid input with 400 and does not write", async () => {
    const res = await POST(jsonReq("POST", { ...validBody, artistIds: [] }));
    expect(res.status).toBe(400);
    expect(product.create).not.toHaveBeenCalled();
  });

  it("writes an initial IN transaction for the default quantity (1) and returns it merged", async () => {
    product.create.mockResolvedValue(ROW);
    mockApply.mockResolvedValue({ ok: true, quantity: 1, appliedQuantity: 1 });
    const res = await POST(jsonReq("POST", validBody));
    expect(res.status).toBe(201);
    expect(mockApply).toHaveBeenCalledWith(expect.anything(), {
      productId: ROW.id,
      type: "IN",
      requestedQuantity: 1,
      actorUserId: "u1",
    });
    const body = await res.json();
    expect(body.quantity).toBe(1);
    expect(body.inStock).toBe(true);
  });

  it("writes an initial IN transaction for an explicit quantity", async () => {
    product.create.mockResolvedValue(ROW);
    mockApply.mockResolvedValue({ ok: true, quantity: 5, appliedQuantity: 5 });
    const res = await POST(jsonReq("POST", { ...validBody, quantity: 5 }));
    expect(res.status).toBe(201);
    expect(mockApply).toHaveBeenCalledWith(expect.anything(), {
      productId: ROW.id,
      type: "IN",
      requestedQuantity: 5,
      actorUserId: "u1",
    });
  });

  it("writes no initial transaction when quantity is 0 (intentionally hidden)", async () => {
    product.create.mockResolvedValue(ROW);
    const res = await POST(jsonReq("POST", { ...validBody, quantity: 0 }));
    expect(res.status).toBe(201);
    expect(mockApply).not.toHaveBeenCalled();
  });

  it("rejects an invalid quantity with 400 and does not write", async () => {
    const res = await POST(jsonReq("POST", { ...validBody, quantity: -1 }));
    expect(res.status).toBe(400);
    expect(product.create).not.toHaveBeenCalled();
  });

  it("returns the 401 from requireAdminUserId", async () => {
    mockRequireAdminUserId.mockResolvedValue({
      denied: new Response(null, { status: 401 }) as never,
    });
    const res = await POST(jsonReq("POST", validBody));
    expect(res.status).toBe(401);
    expect(product.create).not.toHaveBeenCalled();
  });

  it("returns 400 (not an unhandled 500) when the initial stock write fails", async () => {
    // A failure inside applyStockTransaction (e.g. "No change to apply")
    // currently can't happen on create in practice, but this proves the
    // route maps it to a clean 400 like every other caller of
    // applyStockTransaction, instead of an unhandled 500.
    product.create.mockResolvedValue(ROW);
    mockApply.mockResolvedValue({ ok: false, error: "No change to apply" });
    const res = await POST(jsonReq("POST", validBody));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "No change to apply" });
  });

  it("returns 400 (not an unhandled 500) when a relation id does not exist (P2025)", async () => {
    // parseProductInput only checks ids are non-empty; a bogus/just-deleted
    // labelId makes the nested connect throw P2025.
    product.create.mockRejectedValue({ code: "P2025" });
    const res = await POST(jsonReq("POST", validBody));
    expect(res.status).toBe(400);
  });

  it("returns exactly the shared DANGLING_PRODUCT_REFERENCE_ERROR message for a P2025 relation error", async () => {
    // Label/product-type only now — supplier gets its own pre-check and its
    // own distinct message below, so the two constants and their routes
    // can't silently drift apart from each other either.
    product.create.mockRejectedValue({ code: "P2025" });
    const res = await POST(jsonReq("POST", validBody));
    expect(await res.json()).toEqual({ error: DANGLING_PRODUCT_REFERENCE_ERROR });
  });

  it("returns 400 with the distinct DANGLING_SUPPLIER_REFERENCE_ERROR when supplierId doesn't resolve", async () => {
    // components/admin/ProductForm.tsx matches on this exact, supplier-only
    // string to detect a dangling remembered supplier — unlike the shared
    // label/product-type message, it can't be confused with an unrelated
    // dangling reference.
    supplier.findUnique.mockResolvedValue(null);
    const res = await POST(jsonReq("POST", { ...validBody, supplierId: "s-missing" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: DANGLING_SUPPLIER_REFERENCE_ERROR });
    expect(product.create).not.toHaveBeenCalled();
  });

  it("creates the product when supplierId resolves to a real, active supplier", async () => {
    supplier.findUnique.mockResolvedValue({ id: "s1", name: "Beta Distro", active: true });
    product.create.mockResolvedValue(ROW);
    const res = await POST(jsonReq("POST", { ...validBody, supplierId: "s1" }));
    expect(res.status).toBe(201);
  });

  it("returns 400 with INACTIVE_SUPPLIER_REFERENCE_ERROR when the supplier is inactive", async () => {
    // Every supplierId on a create is a new assignment — there's no prior
    // product to already have it — so this check never has an "unchanged"
    // exception the way the PATCH route's does.
    supplier.findUnique.mockResolvedValue({ id: "s1", name: "Beta Distro", active: false });
    const res = await POST(jsonReq("POST", { ...validBody, supplierId: "s1" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: INACTIVE_SUPPLIER_REFERENCE_ERROR });
    expect(product.create).not.toHaveBeenCalled();
  });

  it("links the Various Artists entity (creating it if absent) and stores contents in capitals", async () => {
    product.create.mockResolvedValue(ROW);
    const res = await POST(
      jsonReq("POST", {
        ...validBody,
        artistIds: undefined,
        isVariousArtists: true,
        contents: "Surgeon, Regis",
      }),
    );
    expect(res.status).toBe(201);
    expect(artist.findMany).toHaveBeenCalledWith({
      where: { normalizedName: "various artists" },
    });
    expect(artist.findFirst).toHaveBeenCalledWith({
      where: { name: "VARIOUS ARTISTS" },
    });
    expect(artist.create).toHaveBeenCalledWith({
      data: { name: "VARIOUS ARTISTS", normalizedName: "various artists" },
    });
    expect(product.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        primaryArtistName: "VARIOUS ARTISTS",
        productArtists: { create: [{ artistId: "va1", position: 0 }] },
        isVariousArtists: true,
        // Forced to capitals on save (DJ DMDN requirement).
        contents: "SURGEON, REGIS",
      }),
    });
  });

  it("reuses the same Various Artists entity id across separate VA products", async () => {
    product.create.mockResolvedValue(ROW);
    // The first save's create becomes the second save's exact-name findFirst result.
    artist.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "va1", name: "VARIOUS ARTISTS" });
    await POST(
      jsonReq("POST", { ...validBody, artistIds: undefined, isVariousArtists: true }),
    );
    await POST(
      jsonReq("POST", { ...validBody, artistIds: undefined, isVariousArtists: true }),
    );
    const calls = product.create.mock.calls as { data: { productArtists: { create: { artistId: string }[] } } }[][];
    expect(calls[0][0].data.productArtists.create[0].artistId).toBe("va1");
    expect(calls[1][0].data.productArtists.create[0].artistId).toBe("va1");
    expect(artist.create).toHaveBeenCalledTimes(1);
  });

  it("returns a readable 500 (not an opaque crash) when the Various Artists entity is ambiguous", async () => {
    // Two candidates (e.g. the legacy-imported row and the live entity both
    // still present, mid-migration) -- resolveVariousArtists throws rather
    // than guessing; the route must surface that message, not let it
    // become Next.js's generic unhandled-error response.
    artist.findMany.mockResolvedValue([
      { id: "live", name: "Various Artists" },
      { id: "legacy", name: "VARIOUS ARTISTS" },
    ]);
    const res = await POST(
      jsonReq("POST", { ...validBody, artistIds: undefined, isVariousArtists: true }),
    );
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/Ambiguous Various Artists entity/);
    expect(product.create).not.toHaveBeenCalled();
  });
});

describe("GET /api/admin/products/[id]", () => {
  it("returns a product with relations", async () => {
    product.findUnique.mockResolvedValue(ROW);
    const res = await GET_ONE(jsonReq("GET", null), ctx("p1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(ROW);
  });

  it("returns 404 when not found", async () => {
    product.findUnique.mockResolvedValue(null);
    const res = await GET_ONE(jsonReq("GET", null), ctx("missing"));
    expect(res.status).toBe(404);
  });
});

describe("PATCH /api/admin/products/[id]", () => {
  it("updates from valid input (200)", async () => {
    product.update.mockResolvedValue(ROW);
    const res = await PATCH(jsonReq("PATCH", validBody), ctx("p1"));
    expect(res.status).toBe(200);
    expect(product.update).toHaveBeenCalledWith({
      where: { id: "p1" },
      data: expect.objectContaining({
        primaryArtistName: "Vril",
        productArtists: {
          deleteMany: {},
          create: [{ artistId: "a1", position: 0 }],
        },
        productGenres: {
          deleteMany: {},
          create: [{ genreId: "g1", position: 0 }],
        },
        price: "24.99",
      }),
    });
  });

  it("returns 400 when the primary artist no longer exists", async () => {
    artist.findMany.mockResolvedValue([]);
    const res = await PATCH(jsonReq("PATCH", validBody), ctx("p1"));
    expect(res.status).toBe(400);
    expect(product.update).not.toHaveBeenCalled();
  });

  it("returns 400 when the primary genre no longer exists", async () => {
    genre.findMany.mockResolvedValue([]);
    const res = await PATCH(jsonReq("PATCH", validBody), ctx("p1"));
    expect(res.status).toBe(400);
    expect(product.update).not.toHaveBeenCalled();
  });

  it("returns 400 when a non-primary artist no longer exists", async () => {
    artist.findMany.mockResolvedValue([{ id: "a1", name: "Vril" }]);
    const res = await PATCH(
      jsonReq("PATCH", { ...validBody, artistIds: ["a1", "a2"] }),
      ctx("p1"),
    );
    expect(res.status).toBe(400);
    expect(product.update).not.toHaveBeenCalled();
  });

  it("rejects invalid input with 400", async () => {
    const res = await PATCH(
      jsonReq("PATCH", { ...validBody, price: "-5" }),
      ctx("p1"),
    );
    expect(res.status).toBe(400);
    expect(product.update).not.toHaveBeenCalled();
  });

  it("returns 404 when the product was deleted concurrently (P2025)", async () => {
    product.update.mockRejectedValue({ code: "P2025" });
    const res = await PATCH(jsonReq("PATCH", validBody), ctx("gone"));
    expect(res.status).toBe(404);
  });

  it("clears contents to null when toggling isVariousArtists off", async () => {
    product.update.mockResolvedValue(ROW);
    const res = await PATCH(
      jsonReq("PATCH", { ...validBody, isVariousArtists: false, contents: "stale" }),
      ctx("p1"),
    );
    expect(res.status).toBe(200);
    expect(product.update).toHaveBeenCalledWith({
      where: { id: "p1" },
      data: expect.objectContaining({ contents: null, isVariousArtists: false }),
    });
  });

  it("requires a real artist selection when isVariousArtists is false and none given", async () => {
    const res = await PATCH(
      jsonReq("PATCH", { ...validBody, artistIds: [], isVariousArtists: false }),
      ctx("p1"),
    );
    expect(res.status).toBe(400);
    expect(product.update).not.toHaveBeenCalled();
  });

  it("returns a readable 500 (not an opaque crash) when the Various Artists entity is ambiguous", async () => {
    artist.findMany.mockResolvedValue([
      { id: "live", name: "Various Artists" },
      { id: "legacy", name: "VARIOUS ARTISTS" },
    ]);
    const res = await PATCH(
      jsonReq("PATCH", { ...validBody, artistIds: undefined, isVariousArtists: true }),
      ctx("p1"),
    );
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/Ambiguous Various Artists entity/);
    expect(product.update).not.toHaveBeenCalled();
  });

  // The picker must still show a product's current supplier even once
  // that supplier has gone inactive, and saving must not clear or change
  // it — docs/features/supplier-active-status.md. Re-sending the same
  // (inactive) supplierId must succeed without even resolving it, since
  // nothing about the assignment is changing.
  it("keeps an unchanged supplier even if it's now inactive, without checking its active flag", async () => {
    product.findUnique.mockResolvedValue({ supplierId: "s1" });
    product.update.mockResolvedValue(ROW);
    const res = await PATCH(
      jsonReq("PATCH", { ...validBody, supplierId: "s1" }),
      ctx("p1"),
    );
    expect(res.status).toBe(200);
    expect(supplier.findUnique).not.toHaveBeenCalled();
    expect(product.update).toHaveBeenCalled();
  });

  it("returns 400 with INACTIVE_SUPPLIER_REFERENCE_ERROR when newly assigning an inactive supplier", async () => {
    product.findUnique.mockResolvedValue({ supplierId: null });
    supplier.findUnique.mockResolvedValue({ id: "s2", name: "Gamma", active: false });
    const res = await PATCH(
      jsonReq("PATCH", { ...validBody, supplierId: "s2" }),
      ctx("p1"),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: INACTIVE_SUPPLIER_REFERENCE_ERROR });
    expect(product.update).not.toHaveBeenCalled();
  });

  it("returns 400 with DANGLING_SUPPLIER_REFERENCE_ERROR when newly assigning a supplier that no longer exists", async () => {
    product.findUnique.mockResolvedValue({ supplierId: null });
    supplier.findUnique.mockResolvedValue(null);
    const res = await PATCH(
      jsonReq("PATCH", { ...validBody, supplierId: "s-missing" }),
      ctx("p1"),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: DANGLING_SUPPLIER_REFERENCE_ERROR });
    expect(product.update).not.toHaveBeenCalled();
  });

  it("creates the link when changing to a different, active supplier", async () => {
    product.findUnique.mockResolvedValue({ supplierId: "s1" });
    supplier.findUnique.mockResolvedValue({ id: "s2", name: "Gamma", active: true });
    product.update.mockResolvedValue(ROW);
    const res = await PATCH(
      jsonReq("PATCH", { ...validBody, supplierId: "s2" }),
      ctx("p1"),
    );
    expect(res.status).toBe(200);
    expect(product.update).toHaveBeenCalled();
  });

  it("returns 404 when the product no longer exists and the request changes its supplier", async () => {
    product.findUnique.mockResolvedValue(null);
    const res = await PATCH(
      jsonReq("PATCH", { ...validBody, supplierId: "s1" }),
      ctx("gone"),
    );
    expect(res.status).toBe(404);
    expect(product.update).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/admin/products/[id]", () => {
  it("deletes and returns ok", async () => {
    product.delete.mockResolvedValue(ROW);
    const res = await DELETE(jsonReq("DELETE", null), ctx("p1"));
    expect(res.status).toBe(200);
    expect(product.delete).toHaveBeenCalledWith({ where: { id: "p1" } });
  });

  it("returns 404 when the product does not exist (P2025)", async () => {
    product.delete.mockRejectedValue({ code: "P2025" });
    const res = await DELETE(jsonReq("DELETE", null), ctx("missing"));
    expect(res.status).toBe(404);
  });

  it("409s (not an unhandled 500) when the product has stock history (P2003)", async () => {
    product.delete.mockRejectedValue({ code: "P2003" });
    const res = await DELETE(jsonReq("DELETE", null), ctx("p1"));
    expect(res.status).toBe(409);
  });
});
