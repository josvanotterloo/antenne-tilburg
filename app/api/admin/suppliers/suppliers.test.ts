// @vitest-environment node
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";

vi.mock("@/lib/api-auth", () => ({ requireAdmin: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/db", () => ({
  db: {
    supplier: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      findUnique: vi.fn(),
    },
  },
}));

import { db } from "@/lib/db";
import { GET, POST } from "@/app/api/admin/suppliers/route";
import { PATCH, DELETE } from "@/app/api/admin/suppliers/[id]/route";
import { requireAdmin } from "@/lib/api-auth";
import { INACTIVE_SUPPLIER_DUPLICATE_ERROR } from "@/lib/product-errors";

const supplier = db.supplier as unknown as {
  findMany: Mock; findFirst: Mock; create: Mock; update: Mock; delete: Mock; findUnique: Mock;
};
const mockRequireAdmin = vi.mocked(requireAdmin);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (method: string, url: string, body?: unknown) =>
  new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireAdmin.mockResolvedValue(null);
  // Explicit default so a later test can't inherit an earlier test's
  // findFirst duplicate-match leak — vi.clearAllMocks() clears call
  // history but not a prior mockResolvedValue() (see tasks/lessons.md,
  // 2026-10-18). Every test starts from "no duplicate" unless it overrides.
  supplier.findFirst.mockResolvedValue(null);
});

describe("GET /api/admin/suppliers", () => {
  it("searches by name (?q=), capped and alphabetical", async () => {
    supplier.findMany.mockResolvedValue([{ id: "s1", name: "Kalahari Oyster Cult" }]);
    const res = await GET(req("GET", "http://t/api/admin/suppliers?q=kala"));
    expect(res.status).toBe(200);
    expect(supplier.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { name: { contains: "kala", mode: "insensitive" } },
        orderBy: { name: "asc" },
        take: 20,
      }),
    );
  });

  it("stays unfiltered by active status by default", async () => {
    supplier.findMany.mockResolvedValue([]);
    await GET(req("GET", "http://t/api/admin/suppliers"));
    expect(supplier.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: {} }),
    );
  });

  // The product and label supplier pickers opt in with this — see
  // docs/features/supplier-active-status.md.
  it("filters to active-only when ?activeOnly=1 is passed", async () => {
    supplier.findMany.mockResolvedValue([]);
    await GET(req("GET", "http://t/api/admin/suppliers?q=kala&activeOnly=1"));
    expect(supplier.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { name: { contains: "kala", mode: "insensitive" }, active: true },
      }),
    );
  });
});

describe("POST /api/admin/suppliers", () => {
  it("creates a supplier (201)", async () => {
    supplier.findFirst.mockResolvedValue(null);
    supplier.create.mockResolvedValue({ id: "s1", name: "X", contact: null });
    const res = await POST(req("POST", "http://t/api/admin/suppliers", { name: "X" }));
    expect(res.status).toBe(201);
  });

  it("400s a blank name", async () => {
    const res = await POST(req("POST", "http://t/api/admin/suppliers", { name: "" }));
    expect(res.status).toBe(400);
    expect(supplier.create).not.toHaveBeenCalled();
  });

  it("collapses internal whitespace before the duplicate check and the create", async () => {
    supplier.findFirst.mockResolvedValue(null);
    supplier.create.mockResolvedValue({ id: "s1", name: "Kala Hari", contact: null });
    await POST(req("POST", "http://t/api/admin/suppliers", { name: "Kala   Hari" }));
    expect(supplier.findFirst).toHaveBeenCalledWith({
      where: { name: { equals: "Kala Hari", mode: "insensitive" } },
      select: { id: true, active: true },
    });
    expect(supplier.create).toHaveBeenCalledWith({
      data: { name: "Kala Hari" },
    });
  });

  it("409s a case-insensitive duplicate against an active supplier, without creating", async () => {
    supplier.findFirst.mockResolvedValue({ id: "existing", active: true });
    const res = await POST(req("POST", "http://t/api/admin/suppliers", { name: "KALAHARI" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: '"KALAHARI" already exists' });
    expect(supplier.create).not.toHaveBeenCalled();
  });

  it("409s with the distinct inactive-duplicate message against an inactive supplier, without creating", async () => {
    supplier.findFirst.mockResolvedValue({ id: "existing", active: false });
    const res = await POST(req("POST", "http://t/api/admin/suppliers", { name: "Kalahari" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: INACTIVE_SUPPLIER_DUPLICATE_ERROR });
    expect(supplier.create).not.toHaveBeenCalled();
  });

  it("409s a duplicate name", async () => {
    supplier.create.mockRejectedValue({ code: "P2002" });
    const res = await POST(req("POST", "http://t/api/admin/suppliers", { name: "X" }));
    expect(res.status).toBe(409);
  });
});

describe("PATCH /api/admin/suppliers/[id]", () => {
  it("updates name/contact", async () => {
    supplier.update.mockResolvedValue({ id: "s1", name: "Y", contact: "ask Jules" });
    const res = await PATCH(req("PATCH", "http://t/x", { name: "Y", contact: "ask Jules" }), ctx("s1"));
    expect(res.status).toBe(200);
  });

  it("409s a duplicate name on update", async () => {
    supplier.update.mockRejectedValue({ code: "P2002" });
    const res = await PATCH(req("PATCH", "http://t/x", { name: "Y" }), ctx("s1"));
    expect(res.status).toBe(409);
  });

  it("404s an unknown supplier on update", async () => {
    supplier.update.mockRejectedValue({ code: "P2025" });
    const res = await PATCH(req("PATCH", "http://t/x", { name: "Y" }), ctx("missing"));
    expect(res.status).toBe(404);
  });

  // The admin form no longer sends `contact` at all. Proves the real route
  // handler leaves an existing contact value alone when the request omits
  // the key, rather than clearing it (see lib/supplier-input.ts).
  it("leaves an existing contact unchanged when the request omits it", async () => {
    supplier.update.mockResolvedValue({ id: "s1", name: "Y", contact: "ask Jules" });
    const res = await PATCH(req("PATCH", "http://t/x", { name: "Y" }), ctx("s1"));
    expect(res.status).toBe(200);
    expect(supplier.update).toHaveBeenCalledWith({
      where: { id: "s1" },
      data: { name: "Y" },
    });
    expect(await res.json()).toMatchObject({ contact: "ask Jules" });
  });

  // Same proof as the contact test above, for the new active flag — see
  // lib/supplier-input.ts and docs/features/supplier-active-status.md.
  it("leaves an existing active flag unchanged when the request omits it", async () => {
    supplier.update.mockResolvedValue({ id: "s1", name: "Y", active: false });
    const res = await PATCH(req("PATCH", "http://t/x", { name: "Y" }), ctx("s1"));
    expect(res.status).toBe(200);
    expect(supplier.update).toHaveBeenCalledWith({
      where: { id: "s1" },
      data: { name: "Y" },
    });
    expect(await res.json()).toMatchObject({ active: false });
  });

  it("toggles active when the request sends it explicitly", async () => {
    supplier.update.mockResolvedValue({ id: "s1", name: "Y", active: false });
    const res = await PATCH(
      req("PATCH", "http://t/x", { name: "Y", active: false }),
      ctx("s1"),
    );
    expect(res.status).toBe(200);
    expect(supplier.update).toHaveBeenCalledWith({
      where: { id: "s1" },
      data: { name: "Y", active: false },
    });
  });
});

describe("DELETE /api/admin/suppliers/[id]", () => {
  it("404s when the supplier doesn't exist", async () => {
    supplier.findUnique.mockResolvedValue(null);
    const res = await DELETE(req("DELETE", "http://t/x"), ctx("missing"));
    expect(res.status).toBe(404);
  });

  it("409s (with count) when supply orders exist", async () => {
    supplier.findUnique.mockResolvedValue({ id: "s1", _count: { supplyOrders: 2 } });
    const res = await DELETE(req("DELETE", "http://t/x"), ctx("s1"));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ count: 2 });
    expect(supplier.delete).not.toHaveBeenCalled();
  });

  it("deletes when no supply orders exist", async () => {
    supplier.findUnique.mockResolvedValue({ id: "s1", _count: { supplyOrders: 0 } });
    const res = await DELETE(req("DELETE", "http://t/x"), ctx("s1"));
    expect(res.status).toBe(200);
    expect(supplier.delete).toHaveBeenCalledWith({ where: { id: "s1" } });
  });

  it("409s a supplier still linked to products or labels, not just supply orders", async () => {
    supplier.findUnique.mockResolvedValue({
      id: "s1",
      _count: { supplyOrders: 0, products: 2, labels: 1 },
    });
    const res = await DELETE(req("DELETE", "http://t/x"), ctx("s1"));
    expect(res.status).toBe(409);
    expect(supplier.delete).not.toHaveBeenCalled();
  });
});
