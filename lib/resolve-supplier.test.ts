// @vitest-environment node
import { describe, it, expect, vi } from "vitest";

import { resolveSupplier, type SupplierDelegate } from "@/lib/resolve-supplier";

function fakeDelegate(rows: { id: string; name: string; active: boolean }[]): SupplierDelegate {
  return {
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
      rows.find((r) => r.id === where.id) ?? null,
    ),
  };
}

describe("resolveSupplier", () => {
  it("resolves an existing supplier", async () => {
    const delegate = fakeDelegate([{ id: "s1", name: "Beta Distro", active: true }]);
    expect(await resolveSupplier(delegate, "s1")).toEqual({
      id: "s1",
      name: "Beta Distro",
      active: true,
    });
  });

  it("returns null when the supplier no longer exists", async () => {
    const delegate = fakeDelegate([{ id: "s1", name: "Beta Distro", active: true }]);
    expect(await resolveSupplier(delegate, "s-missing")).toBeNull();
  });
});
