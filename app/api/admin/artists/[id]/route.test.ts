// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/api-auth", () => ({ requireAdmin: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    artist: {
      update: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      delete: vi.fn(),
    },
    product: { updateMany: vi.fn() },
    $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  },
}));

import { requireAdmin } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { PATCH, DELETE } from "@/app/api/admin/artists/[id]/route";
import { VARIOUS_ARTISTS_NAME } from "@/lib/resolve-artists";
import { normalizeReferenceName } from "@/lib/reference-dedupe";

const mockRequireAdmin = vi.mocked(requireAdmin);

function jsonRequest(body: unknown) {
  return new Request("http://test/api/admin/artists/1", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const delReq = () => new Request("http://test", { method: "DELETE" });

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireAdmin.mockResolvedValue(null);
  vi.mocked(db.artist.findFirst).mockResolvedValue(null); // no normalized-name duplicate
  vi.mocked(db.artist.findUnique).mockResolvedValue(null); // vi.clearAllMocks() doesn't reset mockResolvedValue
});

describe("PATCH /api/admin/artists/[id]", () => {
  it("renames the artist to capitals and updates primaryArtistName on its position-0 products", async () => {
    // DJ DMDN requirement: forced capitals on save, regardless of typed casing.
    vi.mocked(db.artist.update).mockResolvedValue({ id: "1", name: "HOUSE" } as never);
    vi.mocked(db.product.updateMany).mockResolvedValue({ count: 2 } as never);

    const res = await PATCH(jsonRequest({ name: "house" }), ctx("1"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "1", name: "HOUSE" });
    expect(db.artist.update).toHaveBeenCalledWith({
      where: { id: "1" },
      data: { name: "HOUSE", normalizedName: "house" },
    });
    expect(db.product.updateMany).toHaveBeenCalledWith({
      where: { productArtists: { some: { artistId: "1", position: 0 } } },
      data: { primaryArtistName: "HOUSE" },
    });
  });

  it("gracefully no-ops (200, unchanged) instead of 409 when an incidental re-save's promotion collides with a pre-existing near-duplicate", async () => {
    // A pre-existing near-duplicate pair scripts/uppercase-names.ts's
    // collision detector reports but deliberately leaves untouched (see
    // docs/features/uppercase-names.md) -- an admin merely opening and
    // re-saving this row with no actual edit must never see a save
    // failure for a promotion they didn't ask for. Real promotion of
    // existing data is the uppercase script's job, with its own collision
    // detection.
    vi.mocked(db.artist.findUnique).mockResolvedValue({
      name: "Jeff Mills",
      normalizedName: "jeff mills",
    } as never);
    vi.mocked(db.artist.update).mockRejectedValue({ code: "P2002" });

    const res = await PATCH(jsonRequest({ name: "Jeff Mills" }), ctx("1"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "1", name: "Jeff Mills" });
    // The dedupe check is still correctly skipped (nameUnchanged) -- the
    // 409-avoidance comes from catching the write's own P2002, not from
    // short-circuiting before attempting it.
    expect(db.artist.findFirst).not.toHaveBeenCalled();
  });

  it("still persists a deliberate same-identity edit (e.g. a whitespace fix) rather than discarding it as a no-op", async () => {
    // normalizedName is unchanged ("jeff mills" either way), but the exact
    // stored string differs -- this is a real edit, not an incidental
    // re-save, and must actually be written when nothing else blocks it.
    vi.mocked(db.artist.findUnique).mockResolvedValue({
      name: "JEFF  MILLS", // double space, e.g. a legacy-imported row
      normalizedName: "jeff mills",
    } as never);
    vi.mocked(db.artist.update).mockResolvedValue({ id: "1", name: "JEFF MILLS" } as never);
    vi.mocked(db.product.updateMany).mockResolvedValue({ count: 0 } as never);

    const res = await PATCH(jsonRequest({ name: "Jeff Mills" }), ctx("1"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "1", name: "JEFF MILLS" });
    expect(db.artist.update).toHaveBeenCalledWith({
      where: { id: "1" },
      data: { name: "JEFF MILLS", normalizedName: "jeff mills" },
    });
  });

  it("surfaces a 409, not a silent no-op, when a deliberate edit collides with a different existing row", async () => {
    // Same normalizedName as the "still persists a deliberate edit" case
    // above, but this time the write actually collides -- forceCapitals of
    // the *stored* name ("JEFF  MILLS", double space) is not equal to the
    // requested name ("JEFF MILLS"), so this is a real edit, not a pure
    // capitals promotion, and a P2002 here must be a genuine 409, never
    // silently swallowed with the old, uncorrected name.
    vi.mocked(db.artist.findUnique).mockResolvedValue({
      name: "JEFF  MILLS",
      normalizedName: "jeff mills",
    } as never);
    vi.mocked(db.artist.update).mockRejectedValue({ code: "P2002" });

    const res = await PATCH(jsonRequest({ name: "Jeff Mills" }), ctx("1"));

    expect(res.status).toBe(409);
    expect(db.artist.update).toHaveBeenCalledWith({
      where: { id: "1" },
      data: { name: "JEFF MILLS", normalizedName: "jeff mills" },
    });
  });

  it("rejects a blank name with 400 and does not write", async () => {
    const res = await PATCH(jsonRequest({ name: "   " }), ctx("1"));
    expect(res.status).toBe(400);
    expect(db.artist.update).not.toHaveBeenCalled();
  });

  it("returns 409 when renamed to an existing name (P2002)", async () => {
    vi.mocked(db.artist.update).mockRejectedValue({ code: "P2002" });
    const res = await PATCH(jsonRequest({ name: "House" }), ctx("1"));
    expect(res.status).toBe(409);
  });

  it("allows an unchanged name even when another artist has a legacy normalized duplicate", async () => {
    vi.mocked(db.artist.findUnique).mockResolvedValue({
      name: "House",
      normalizedName: "house",
    } as never);
    vi.mocked(db.artist.findFirst).mockResolvedValue({ id: "legacy-duplicate" } as never);
    vi.mocked(db.artist.update).mockResolvedValue({ id: "1", name: "House" } as never);
    vi.mocked(db.product.updateMany).mockResolvedValue({ count: 0 } as never);

    const res = await PATCH(jsonRequest({ name: "House" }), ctx("1"));

    expect(res.status).toBe(200);
    expect(db.artist.findFirst).not.toHaveBeenCalled();
  });

  it("rejects a normalized-duplicate rename, excluding itself, before the write", async () => {
    vi.mocked(db.artist.findFirst).mockResolvedValue({ id: "other" } as never);

    const res = await PATCH(jsonRequest({ name: "HOUSE" }), ctx("1"));

    expect(res.status).toBe(409);
    expect(db.artist.findFirst).toHaveBeenCalledWith({
      where: { normalizedName: "house", id: { not: "1" } },
      select: { id: true },
    });
    expect(db.artist.update).not.toHaveBeenCalled();
  });

  it("returns the 401 from requireAdmin without hitting the db", async () => {
    mockRequireAdmin.mockResolvedValue(new Response(null, { status: 401 }) as never);
    const res = await PATCH(jsonRequest({ name: "House" }), ctx("1"));
    expect(res.status).toBe(401);
    expect(db.artist.update).not.toHaveBeenCalled();
  });

  it("refuses to rename the shared Various Artists entity", async () => {
    vi.mocked(db.artist.findUnique).mockResolvedValue({
      id: "va1",
      name: VARIOUS_ARTISTS_NAME,
      normalizedName: normalizeReferenceName(VARIOUS_ARTISTS_NAME),
    } as never);
    const res = await PATCH(jsonRequest({ name: "Compilation Artists" }), ctx("va1"));
    expect(res.status).toBe(400);
    expect(db.artist.update).not.toHaveBeenCalled();
  });

  // Merge-order safety (see docs/features/uppercase-names.md): the guard
  // must fire on normalizedName, not an exact `name` match, so a brief
  // casing mismatch between the stored row and the running code's
  // VARIOUS_ARTISTS_NAME constant (script run vs. code deploy landing out
  // of lockstep) never lets the shared entity slip through un-guarded.
  it("refuses to rename the VA entity even if its stored name's casing currently differs from the constant", async () => {
    vi.mocked(db.artist.findUnique).mockResolvedValue({
      id: "va1",
      name: "Various Artists", // not yet uppercased, simulating a pre-migration row
      normalizedName: normalizeReferenceName(VARIOUS_ARTISTS_NAME),
    } as never);
    const res = await PATCH(jsonRequest({ name: "Compilation Artists" }), ctx("va1"));
    expect(res.status).toBe(400);
    expect(db.artist.update).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/admin/artists/[id]", () => {
  it("returns 404 when the artist does not exist", async () => {
    vi.mocked(db.artist.findUnique).mockResolvedValue(null);
    const res = await DELETE(delReq(), ctx("missing"));
    expect(res.status).toBe(404);
    expect(db.artist.delete).not.toHaveBeenCalled();
  });

  it("is guarded (409) when products are still linked", async () => {
    vi.mocked(db.artist.findUnique).mockResolvedValue({
      id: "1",
      name: "Vril",
      _count: { productArtists: 3 },
    } as never);
    const res = await DELETE(delReq(), ctx("1"));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ count: 3 });
    expect(db.artist.delete).not.toHaveBeenCalled();
  });

  it("deletes when no products are linked", async () => {
    vi.mocked(db.artist.findUnique).mockResolvedValue({
      id: "1",
      name: "Vril",
      _count: { productArtists: 0 },
    } as never);
    const res = await DELETE(delReq(), ctx("1"));
    expect(res.status).toBe(200);
    expect(db.artist.delete).toHaveBeenCalledWith({ where: { id: "1" } });
  });
});
