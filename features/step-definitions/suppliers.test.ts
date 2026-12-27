// @vitest-environment node
import { loadFeature, describeFeature } from "@amiceli/vitest-cucumber";
import { vi, expect, type Mock } from "vitest";

vi.mock("@/lib/api-auth", () => ({
  requireAdmin: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn().mockResolvedValue({ user: { locale: "NL" } }),
}));
vi.mock("@/lib/db", () => ({
  db: { supplier: { findMany: vi.fn(), count: vi.fn() } },
}));

import { db } from "@/lib/db";
import AdminSuppliersPage from "@/app/admin/catalog/suppliers/page";
import { GET as getSuppliers } from "@/app/api/admin/suppliers/route";

// Cast, not vi.mocked — same reasoning as products.test.ts's `supplier`
// alias: the real Prisma delegate's type is too strict for a hand-written
// mockImplementation taking just `{ where }`.
const supplier = db.supplier as unknown as { findMany: Mock; count: Mock };

const feature = await loadFeature("features/suppliers.feature");

const ACTIVE = { id: "s1", name: "Kalahari Oyster Cult", active: true };
const INACTIVE = { id: "s2", name: "Ghost Distro", active: false };
const ALL = [ACTIVE, INACTIVE];

describeFeature(feature, ({ Scenario, BeforeEachScenario }) => {
  BeforeEachScenario(() => {
    vi.clearAllMocks();
    supplier.count.mockResolvedValue(ALL.length);
  });

  Scenario(
    "The suppliers list defaults to showing only active suppliers",
    ({ Given, When, Then }) => {
      Given("a mix of active and inactive suppliers exists", () => {
        supplier.findMany.mockImplementation(
          async ({ where }: { where: { active?: boolean } }) =>
            (where.active ? ALL.filter((s) => s.active) : ALL) as never,
        );
      });

      When("an admin opens the suppliers list with no filter", async () => {
        await AdminSuppliersPage({ searchParams: Promise.resolve({}) });
      });

      Then("only the active suppliers are shown", () => {
        expect(supplier.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: { active: true } }),
        );
      });
    },
  );

  Scenario(
    "Including inactive suppliers in the suppliers list",
    ({ Given, When, Then }) => {
      Given("a mix of active and inactive suppliers exists", () => {
        supplier.findMany.mockResolvedValue(ALL as never);
      });

      When(
        "an admin opens the suppliers list with inactive suppliers included",
        async () => {
          await AdminSuppliersPage({
            searchParams: Promise.resolve({ active: "false" }),
          });
        },
      );

      Then("both active and inactive suppliers are shown", () => {
        expect(supplier.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: {} }),
        );
      });
    },
  );

  Scenario(
    "The add-product supplier picker only offers active suppliers",
    ({ Given, When, Then }) => {
      let offered: { id: string; name: string }[];

      Given("a mix of active and inactive suppliers exists", () => {
        supplier.findMany.mockImplementation(
          async ({ where }: { where: { active?: boolean } }) =>
            (where.active ? ALL.filter((s) => s.active) : ALL) as never,
        );
      });

      When("the add-product form searches for a supplier", async () => {
        const res = await getSuppliers(
          new Request("http://t/api/admin/suppliers?q=&activeOnly=1"),
        );
        offered = await res.json();
      });

      Then("only the active suppliers are offered", () => {
        expect(offered).toEqual([{ id: "s1", name: "Kalahari Oyster Cult", active: true }]);
      });
    },
  );
});
