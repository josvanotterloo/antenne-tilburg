// @vitest-environment node
import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";

vi.mock("@/lib/api-auth", () => ({ requireAdmin: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/db", () => ({
  db: {
    label: {
      update: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      delete: vi.fn(),
    },
  },
}));

import { db } from "@/lib/db";
import { PATCH, DELETE } from "@/app/api/admin/labels/[id]/route";
import { requireAdmin } from "@/lib/api-auth";

const label = db.label as unknown as {
  update: Mock;
  findFirst: Mock;
  findUnique: Mock;
  delete: Mock;
};
const mockRequireAdmin = vi.mocked(requireAdmin);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const patchReq = (body: unknown) =>
  new Request("http://t/x", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const delReq = () => new Request("http://t/x", { method: "DELETE" });

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireAdmin.mockResolvedValue(null);
  label.findFirst.mockResolvedValue(null); // no normalized-name duplicate
  label.findUnique.mockResolvedValue(null); // vi.clearAllMocks() doesn't reset mockResolvedValue
});

describe("PATCH /api/admin/labels/[id]", () => {
  it("updates name and supplierId, returns the shaped item", async () => {
    label.update.mockResolvedValue({
      id: "l1",
      name: "Warp Records",
      supplier: { id: "s1", name: "Beta" },
    });
    const res = await PATCH(patchReq({ name: "Warp Records", supplierId: "s1" }), ctx("l1"));
    expect(res.status).toBe(200);
    expect(label.update).toHaveBeenCalledWith({
      where: { id: "l1" },
      data: {
        name: "Warp Records",
        normalizedName: "warp records",
        supplierId: "s1",
      },
      include: { supplier: true },
    });
    expect(await res.json()).toEqual({
      id: "l1",
      name: "Warp Records",
      supplierId: "s1",
      supplierName: "Beta",
    });
  });

  it("leaves supplierId untouched when the request body omits it (absent-key rule)", async () => {
    label.update.mockResolvedValue({
      id: "l1",
      name: "Warp Records",
      supplier: { id: "s1", name: "Beta" },
    });
    const res = await PATCH(patchReq({ name: "Warp Records" }), ctx("l1"));
    expect(res.status).toBe(200);
    expect(label.update).toHaveBeenCalledWith({
      where: { id: "l1" },
      data: { name: "Warp Records", normalizedName: "warp records" },
      include: { supplier: true },
    });
  });

  it("clears supplierId when the request body explicitly sends it as null", async () => {
    label.update.mockResolvedValue({ id: "l1", name: "Warp Records", supplier: null });
    const res = await PATCH(
      patchReq({ name: "Warp Records", supplierId: null }),
      ctx("l1"),
    );
    expect(res.status).toBe(200);
    expect(label.update).toHaveBeenCalledWith({
      where: { id: "l1" },
      data: { name: "Warp Records", normalizedName: "warp records", supplierId: null },
      include: { supplier: true },
    });
  });

  it("404s an unknown label", async () => {
    label.update.mockRejectedValue({ code: "P2025" });
    const res = await PATCH(patchReq({ name: "X" }), ctx("missing"));
    expect(res.status).toBe(404);
  });

  it("409s when the DB's own unique constraint rejects the write (P2002)", async () => {
    label.update.mockRejectedValue({ code: "P2002" });
    const res = await PATCH(patchReq({ name: "Warp" }), ctx("l1"));
    expect(res.status).toBe(409);
  });

  it("400s when the supplier no longer exists (P2003, not an unhandled 500)", async () => {
    label.update.mockRejectedValue({ code: "P2003" });
    const res = await PATCH(patchReq({ name: "Warp", supplierId: "gone" }), ctx("l1"));
    expect(res.status).toBe(400);
  });

  it("returns the 401 from requireAdmin without hitting the db", async () => {
    mockRequireAdmin.mockResolvedValue(new Response(null, { status: 401 }) as never);
    const res = await PATCH(patchReq({ name: "Warp" }), ctx("l1"));
    expect(res.status).toBe(401);
    expect(label.update).not.toHaveBeenCalled();
  });

  it("allows a supplier-only edit (unchanged name) even when another label has a legacy normalized duplicate", async () => {
    label.findFirst.mockResolvedValue({ id: "legacy-duplicate" });
    label.findUnique.mockResolvedValue({ normalizedName: "warp" });
    label.update.mockResolvedValue({
      id: "l1",
      name: "Warp",
      supplier: { id: "s2", name: "Gamma" },
    });

    const res = await PATCH(patchReq({ name: "Warp", supplierId: "s2" }), ctx("l1"));

    expect(res.status).toBe(200);
    expect(label.findFirst).not.toHaveBeenCalled();
    expect(label.update).toHaveBeenCalledWith({
      where: { id: "l1" },
      data: { name: "Warp", normalizedName: "warp", supplierId: "s2" },
      include: { supplier: true },
    });
  });

  it("409s a normalized-duplicate rename, excluding itself, without writing", async () => {
    label.findFirst.mockResolvedValue({ id: "other" });
    const res = await PATCH(patchReq({ name: "WARP" }), ctx("l1"));
    expect(res.status).toBe(409);
    expect(label.findFirst).toHaveBeenCalledWith({
      where: { normalizedName: "warp", id: { not: "l1" } },
      select: { id: true },
    });
    expect(label.update).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/admin/labels/[id]", () => {
  it("409s a label still used by products", async () => {
    label.findUnique.mockResolvedValue({ id: "l1", _count: { products: 2 } });
    const res = await DELETE(delReq(), ctx("l1"));
    expect(res.status).toBe(409);
    expect(label.delete).not.toHaveBeenCalled();
  });

  it("deletes an unused label", async () => {
    label.findUnique.mockResolvedValue({ id: "l1", _count: { products: 0 } });
    label.delete.mockResolvedValue({ id: "l1" });
    const res = await DELETE(delReq(), ctx("l1"));
    expect(res.status).toBe(200);
  });
});
