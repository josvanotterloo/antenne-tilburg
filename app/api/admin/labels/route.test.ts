// @vitest-environment node
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";

vi.mock("@/lib/api-auth", () => ({ requireAdmin: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/db", () => ({
  db: { label: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() } },
}));
vi.mock("@/lib/word-start-search", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/word-start-search")>();
  return { ...actual, searchIdsByWordStart: vi.fn() };
});

import { db } from "@/lib/db";
import { GET, POST } from "@/app/api/admin/labels/route";
import { requireAdmin } from "@/lib/api-auth";
import { searchIdsByWordStart } from "@/lib/word-start-search";

const label = db.label as unknown as { findMany: Mock; findFirst: Mock; create: Mock };
const mockRequireAdmin = vi.mocked(requireAdmin);
const getReq = (q = "") => new Request(`http://t/x?q=${q}`);
const postReq = (body: unknown) =>
  new Request("http://t/x", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireAdmin.mockResolvedValue(null);
  label.findFirst.mockResolvedValue(null); // no normalized-name duplicate
});

// Interface change (flagged per Test Contract): GET used to call
// db.label.findMany with a plain `name: { contains }` where clause for
// every query, blank or not — it now only does that for a blank query
// (including one of only separators); a real query is matched/ordered/
// capped by searchIdsByWordStart (tested on its own in
// lib/word-start-search.test.ts) and hydrated by id.
describe("GET /api/admin/labels", () => {
  it("shapes each row with supplierId/supplierName, on a blank query", async () => {
    label.findMany.mockResolvedValue([
      { id: "l1", name: "Warp", _count: { products: 3 }, supplier: { id: "s1", name: "Beta" } },
      { id: "l2", name: "Ghostly", _count: { products: 0 }, supplier: null },
    ]);
    const res = await GET(getReq());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual([
      { id: "l1", name: "Warp", productCount: 3, supplierId: "s1", supplierName: "Beta" },
      { id: "l2", name: "Ghostly", productCount: 0, supplierId: null, supplierName: null },
    ]);
    expect(searchIdsByWordStart).not.toHaveBeenCalled();
  });

  it("caps results at 20 and orders alphabetically, on a blank query", async () => {
    label.findMany.mockResolvedValue([]);
    await GET(getReq());
    expect(label.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { name: "asc" }, take: 20 }),
    );
  });

  it("treats a query of only separators as blank, same as no q", async () => {
    label.findMany.mockResolvedValue([]);
    await GET(getReq("---"));
    expect(searchIdsByWordStart).not.toHaveBeenCalled();
    expect(label.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { name: "asc" }, take: 20 }),
    );
  });

  it("word-starts a real query, hydrating only the matched ids, in that (already-ranked) order", async () => {
    vi.mocked(searchIdsByWordStart).mockResolvedValue(["l2", "l1"]);
    label.findMany.mockResolvedValue([
      { id: "l1", name: "Warp", _count: { products: 3 }, supplier: { id: "s1", name: "Beta" } },
      { id: "l2", name: "Warp Records", _count: { products: 1 }, supplier: null },
    ]);

    const res = await GET(getReq("warp"));

    expect(searchIdsByWordStart).toHaveBeenCalledWith(expect.anything(), "warp", 20);
    expect(label.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ["l2", "l1"] } } }),
    );
    expect(await res.json()).toEqual([
      { id: "l2", name: "Warp Records", productCount: 1, supplierId: null, supplierName: null },
      { id: "l1", name: "Warp", productCount: 3, supplierId: "s1", supplierName: "Beta" },
    ]);
  });

  it("returns an empty list without hydrating when no id matches", async () => {
    vi.mocked(searchIdsByWordStart).mockResolvedValue([]);
    const res = await GET(getReq("zzznomatch"));
    expect(await res.json()).toEqual([]);
    expect(label.findMany).not.toHaveBeenCalled();
  });

  it("returns the 401 from requireAdmin without searching", async () => {
    mockRequireAdmin.mockResolvedValue(new Response(null, { status: 401 }) as never);
    const res = await GET(getReq("warp"));
    expect(res.status).toBe(401);
    expect(searchIdsByWordStart).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/labels", () => {
  it("creates a label with a supplier (201)", async () => {
    label.create.mockResolvedValue({
      id: "l1",
      name: "Warp",
      supplier: { id: "s1", name: "Beta" },
    });
    const res = await POST(postReq({ name: "Warp", supplierId: "s1" }));
    expect(res.status).toBe(201);
    expect(label.create).toHaveBeenCalledWith({
      data: { name: "Warp", normalizedName: "warp", supplierId: "s1" },
      include: { supplier: true },
    });
    expect(await res.json()).toEqual({
      id: "l1",
      name: "Warp",
      supplierId: "s1",
      supplierName: "Beta",
    });
  });

  it("400s a blank name without writing", async () => {
    const res = await POST(postReq({ name: "" }));
    expect(res.status).toBe(400);
    expect(label.create).not.toHaveBeenCalled();
  });

  it("409s a duplicate name", async () => {
    label.create.mockRejectedValue({ code: "P2002" });
    const res = await POST(postReq({ name: "Warp" }));
    expect(res.status).toBe(409);
  });

  it("400s when the supplier no longer exists (P2003, not an unhandled 500)", async () => {
    label.create.mockRejectedValue({ code: "P2003" });
    const res = await POST(postReq({ name: "Warp", supplierId: "gone" }));
    expect(res.status).toBe(400);
  });

  it("409s a normalized-duplicate name (case/whitespace/& variant) without writing", async () => {
    label.findFirst.mockResolvedValue({ id: "existing" });
    const res = await POST(postReq({ name: "WARP" }));
    expect(res.status).toBe(409);
    expect(label.findFirst).toHaveBeenCalledWith({
      where: { normalizedName: "warp" },
      select: { id: true },
    });
    expect(label.create).not.toHaveBeenCalled();
  });

  it("returns the 401 from requireAdmin without hitting the db", async () => {
    mockRequireAdmin.mockResolvedValue(new Response(null, { status: 401 }) as never);
    const res = await POST(postReq({ name: "Warp" }));
    expect(res.status).toBe(401);
    expect(label.create).not.toHaveBeenCalled();
  });
});
