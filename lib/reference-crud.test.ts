// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/api-auth", () => ({ requireAdmin: vi.fn(), requireAdminUserId: vi.fn() }));

import { requireAdmin, requireAdminUserId } from "@/lib/api-auth";
import {
  collectionHandlers,
  itemHandlers,
  type ReferenceDelegate,
} from "@/lib/reference-crud";

const mockRequireAdmin = vi.mocked(requireAdmin);
const mockRequireAdminUserId = vi.mocked(requireAdminUserId);

function makeDelegate() {
  const fns = {
    findMany: vi.fn(),
    findFirst: vi.fn().mockResolvedValue(null), // no normalized-name duplicate by default
    create: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
  return { fns, delegate: fns as unknown as ReferenceDelegate };
}

function jsonRequest(body: unknown) {
  return new Request("http://test/api/admin/labels", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const delReq = () => new Request("http://test", { method: "DELETE" });

describe("collectionHandlers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAdmin.mockResolvedValue(null); // allowed by default
    mockRequireAdminUserId.mockResolvedValue({ userId: "u1" });
  });

  it("GET returns the first page ordered by name, with each item's product count", async () => {
    const { fns, delegate } = makeDelegate();
    fns.findMany.mockResolvedValue([
      { id: "1", name: "Techno", _count: { products: 3 } },
    ]);
    const { GET } = collectionHandlers(delegate);

    const res = await GET(new Request("http://test/api"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([{ id: "1", name: "Techno", productCount: 3 }]);
    expect(fns.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { name: "asc" },
      take: 20,
      include: { _count: { select: { products: true } } },
    });
  });

  it("GET filters by ?q= case-insensitively", async () => {
    const { fns, delegate } = makeDelegate();
    fns.findMany.mockResolvedValue([
      { id: "2", name: "Tresor", _count: { products: 0 } },
    ]);
    const { GET } = collectionHandlers(delegate);

    const res = await GET(new Request("http://test/api?q=tre"));

    expect(await res.json()).toEqual([{ id: "2", name: "Tresor", productCount: 0 }]);
    expect(fns.findMany).toHaveBeenCalledWith({
      where: { name: { contains: "tre", mode: "insensitive" } },
      orderBy: { name: "asc" },
      take: 20,
      include: { _count: { select: { products: true } } },
    });
  });

  it("GET maps a custom countField into productCount", async () => {
    const { fns, delegate } = makeDelegate();
    fns.findMany.mockResolvedValue([
      { id: "3", name: "Vril", _count: { productArtists: 7 } },
    ]);
    const { GET } = collectionHandlers(delegate, { countField: "productArtists" });

    const res = await GET(new Request("http://test/api"));

    expect(await res.json()).toEqual([{ id: "3", name: "Vril", productCount: 7 }]);
    expect(fns.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: { _count: { select: { productArtists: true } } },
      }),
    );
  });

  it("GET returns the 401 from requireAdmin without hitting the db", async () => {
    const { fns, delegate } = makeDelegate();
    mockRequireAdmin.mockResolvedValue(
      new Response(null, { status: 401 }) as never,
    );
    const { GET } = collectionHandlers(delegate);

    const res = await GET(new Request("http://test/api"));

    expect(res.status).toBe(401);
    expect(fns.findMany).not.toHaveBeenCalled();
  });

  it("POST trims and creates a valid name", async () => {
    const { fns, delegate } = makeDelegate();
    fns.create.mockResolvedValue({ id: "1", name: "Techno" });
    const { POST } = collectionHandlers(delegate);

    const res = await POST(jsonRequest({ name: "  Techno  " }));

    expect(res.status).toBe(201);
    expect(fns.create).toHaveBeenCalledWith({
      data: { name: "Techno", normalizedName: "techno" },
    });
  });

  it("POST rejects a normalized-duplicate name (case/whitespace/& variant) with 409", async () => {
    const { fns, delegate } = makeDelegate();
    fns.findFirst.mockResolvedValue({ id: "existing" });
    const { POST } = collectionHandlers(delegate);

    const res = await POST(jsonRequest({ name: "TECHNO" }));

    expect(res.status).toBe(409);
    expect(fns.findFirst).toHaveBeenCalledWith({
      where: { normalizedName: "techno" },
      select: { id: true },
    });
    expect(fns.create).not.toHaveBeenCalled();
  });

  it("POST rejects a blank name with 400", async () => {
    const { fns, delegate } = makeDelegate();
    const { POST } = collectionHandlers(delegate);

    const res = await POST(jsonRequest({ name: "   " }));

    expect(res.status).toBe(400);
    expect(fns.create).not.toHaveBeenCalled();
  });

  it("POST returns 409 when the name already exists (P2002)", async () => {
    const { fns, delegate } = makeDelegate();
    fns.create.mockRejectedValue({ code: "P2002" });
    const { POST } = collectionHandlers(delegate);

    const res = await POST(jsonRequest({ name: "Techno" }));

    expect(res.status).toBe(409);
  });

  it("POST returns the 401 from requireAdminUserId without creating", async () => {
    const { fns, delegate } = makeDelegate();
    mockRequireAdminUserId.mockResolvedValue({
      denied: new Response(null, { status: 401 }) as never,
    });
    const { POST } = collectionHandlers(delegate);

    const res = await POST(jsonRequest({ name: "Techno" }));

    expect(res.status).toBe(401);
    expect(fns.create).not.toHaveBeenCalled();
  });

  it("POST applies an opt-in transformName before the dedupe check and the create (e.g. Artist's forceCapitals)", async () => {
    const { fns, delegate } = makeDelegate();
    fns.create.mockResolvedValue({ id: "1", name: "JEFF MILLS" });
    const { POST } = collectionHandlers(delegate, {
      transformName: (name) => name.toUpperCase(),
    });

    const res = await POST(jsonRequest({ name: "  jeff mills  " }));

    expect(res.status).toBe(201);
    expect(fns.findFirst).toHaveBeenCalledWith({
      where: { normalizedName: "jeff mills" },
      select: { id: true },
    });
    expect(fns.create).toHaveBeenCalledWith({
      data: { name: "JEFF MILLS", normalizedName: "jeff mills" },
    });
  });

  it("POST with no transformName leaves the name untouched (Label/Genre/Product Type default)", async () => {
    const { fns, delegate } = makeDelegate();
    fns.create.mockResolvedValue({ id: "1", name: "Techno" });
    const { POST } = collectionHandlers(delegate);

    await POST(jsonRequest({ name: "Techno" }));

    expect(fns.create).toHaveBeenCalledWith({
      data: { name: "Techno", normalizedName: "techno" },
    });
  });
});

describe("itemHandlers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAdmin.mockResolvedValue(null);
    mockRequireAdminUserId.mockResolvedValue({ userId: "u1" });
  });

  it("PATCH updates a valid rename", async () => {
    const { fns, delegate } = makeDelegate();
    fns.update.mockResolvedValue({ id: "1", name: "House" });
    const { PATCH } = itemHandlers(delegate);

    const res = await PATCH(jsonRequest({ name: "House" }), ctx("1"));

    expect(res.status).toBe(200);
    expect(fns.update).toHaveBeenCalledWith({
      where: { id: "1" },
      data: { name: "House", normalizedName: "house" },
    });
  });

  it("PATCH allows an unchanged name even when another row has a legacy normalized duplicate", async () => {
    const { fns, delegate } = makeDelegate();
    fns.findUnique.mockResolvedValue({ normalizedName: "house" });
    fns.findFirst.mockResolvedValue({ id: "legacy-duplicate" });
    fns.update.mockResolvedValue({ id: "1", name: "House" });
    const { PATCH } = itemHandlers(delegate);

    const res = await PATCH(jsonRequest({ name: "House" }), ctx("1"));

    expect(res.status).toBe(200);
    expect(fns.findFirst).not.toHaveBeenCalled();
    expect(fns.update).toHaveBeenCalledWith({
      where: { id: "1" },
      data: { name: "House", normalizedName: "house" },
    });
  });

  it("PATCH rejects a normalized-duplicate rename, excluding itself", async () => {
    const { fns, delegate } = makeDelegate();
    fns.findFirst.mockResolvedValue({ id: "other" });
    const { PATCH } = itemHandlers(delegate);

    const res = await PATCH(jsonRequest({ name: "HOUSE" }), ctx("1"));

    expect(res.status).toBe(409);
    expect(fns.findFirst).toHaveBeenCalledWith({
      where: { normalizedName: "house", id: { not: "1" } },
      select: { id: true },
    });
    expect(fns.update).not.toHaveBeenCalled();
  });

  it("PATCH rejects a blank name with 400", async () => {
    const { fns, delegate } = makeDelegate();
    const { PATCH } = itemHandlers(delegate);

    const res = await PATCH(jsonRequest({ name: "" }), ctx("1"));

    expect(res.status).toBe(400);
    expect(fns.update).not.toHaveBeenCalled();
  });

  it("PATCH returns 409 when renamed to an existing name (P2002)", async () => {
    const { fns, delegate } = makeDelegate();
    fns.update.mockRejectedValue({ code: "P2002" });
    const { PATCH } = itemHandlers(delegate);

    const res = await PATCH(jsonRequest({ name: "House" }), ctx("1"));

    expect(res.status).toBe(409);
  });

  it("DELETE returns 404 when the item does not exist", async () => {
    const { fns, delegate } = makeDelegate();
    fns.findUnique.mockResolvedValue(null);
    const { DELETE } = itemHandlers(delegate);

    const res = await DELETE(delReq(), ctx("missing"));

    expect(res.status).toBe(404);
    expect(fns.delete).not.toHaveBeenCalled();
  });

  it("DELETE is guarded (409) when products are attached", async () => {
    const { fns, delegate } = makeDelegate();
    fns.findUnique.mockResolvedValue({
      id: "1",
      name: "Techno",
      _count: { products: 3 },
    });
    const { DELETE } = itemHandlers(delegate);

    const res = await DELETE(delReq(), ctx("1"));

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ count: 3 });
    expect(fns.delete).not.toHaveBeenCalled();
  });

  it("DELETE uses a custom countField", async () => {
    const { fns, delegate } = makeDelegate();
    fns.findUnique.mockResolvedValue({
      id: "1",
      name: "Techno",
      _count: { productGenres: 5 },
    });
    const { DELETE } = itemHandlers(delegate, { countField: "productGenres" });

    const res = await DELETE(delReq(), ctx("1"));

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ count: 5 });
    expect(fns.findUnique).toHaveBeenCalledWith({
      where: { id: "1" },
      include: { _count: { select: { productGenres: true } } },
    });
    expect(fns.delete).not.toHaveBeenCalled();
  });

  it("DELETE removes the item when no products are attached", async () => {
    const { fns, delegate } = makeDelegate();
    fns.findUnique.mockResolvedValue({
      id: "1",
      name: "Techno",
      _count: { products: 0 },
    });
    const { DELETE } = itemHandlers(delegate);

    const res = await DELETE(delReq(), ctx("1"));

    expect(res.status).toBe(200);
    expect(fns.delete).toHaveBeenCalledWith({ where: { id: "1" } });
  });

  it("DELETE returns the 401 from requireAdminUserId without reading the item", async () => {
    const { fns, delegate } = makeDelegate();
    mockRequireAdminUserId.mockResolvedValue({
      denied: new Response(null, { status: 401 }) as never,
    });
    const { DELETE } = itemHandlers(delegate);

    const res = await DELETE(delReq(), ctx("1"));

    expect(res.status).toBe(401);
    expect(fns.findUnique).not.toHaveBeenCalled();
  });
});

describe("admin.mutation logging", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAdminUserId.mockResolvedValue({ userId: "u1" });
  });

  function captureLogs() {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    return { logSpy, errorSpy };
  }

  it("logs admin.mutation ok with action create and the new row's id on POST", async () => {
    const { fns, delegate } = makeDelegate();
    fns.create.mockResolvedValue({ id: "new1", name: "Techno" });
    const { POST } = collectionHandlers(delegate);
    const { logSpy } = captureLogs();

    await POST(jsonRequest({ name: "Techno" }));

    const event = JSON.parse(logSpy.mock.calls[0][0]);
    expect(event).toMatchObject({
      event: "admin.mutation",
      outcome: "ok",
      entity: "reference_entity",
      action: "create",
      entityId: "new1",
      actorUserId: "u1",
    });
    vi.restoreAllMocks();
  });

  it("logs admin.mutation ok with action update and the row's id on PATCH", async () => {
    const { fns, delegate } = makeDelegate();
    fns.update.mockResolvedValue({ id: "1", name: "House" });
    const { PATCH } = itemHandlers(delegate);
    const { logSpy } = captureLogs();

    await PATCH(jsonRequest({ name: "House" }), ctx("1"));

    const event = JSON.parse(logSpy.mock.calls[0][0]);
    expect(event).toMatchObject({
      event: "admin.mutation",
      outcome: "ok",
      entity: "reference_entity",
      action: "update",
      entityId: "1",
      actorUserId: "u1",
    });
    vi.restoreAllMocks();
  });

  it("logs admin.mutation ok with action delete on DELETE", async () => {
    const { fns, delegate } = makeDelegate();
    fns.findUnique.mockResolvedValue({ id: "1", name: "Techno", _count: { products: 0 } });
    const { DELETE } = itemHandlers(delegate);
    const { logSpy } = captureLogs();

    await DELETE(delReq(), ctx("1"));

    const event = JSON.parse(logSpy.mock.calls[0][0]);
    expect(event).toMatchObject({
      event: "admin.mutation",
      outcome: "ok",
      entity: "reference_entity",
      action: "delete",
      entityId: "1",
      actorUserId: "u1",
    });
    vi.restoreAllMocks();
  });

  it("logs admin.mutation failed when DELETE is blocked by attached products", async () => {
    const { fns, delegate } = makeDelegate();
    fns.findUnique.mockResolvedValue({ id: "1", name: "Techno", _count: { products: 3 } });
    const { DELETE } = itemHandlers(delegate);
    const { errorSpy } = captureLogs();

    await DELETE(delReq(), ctx("1"));

    const event = JSON.parse(errorSpy.mock.calls[0][0]);
    expect(event).toMatchObject({
      event: "admin.mutation",
      outcome: "failed",
      entity: "reference_entity",
      action: "delete",
      entityId: "1",
      actorUserId: "u1",
    });
    vi.restoreAllMocks();
  });
});
