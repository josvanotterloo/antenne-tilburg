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
  db: { supplier: { findMany: vi.fn(), count: vi.fn(), findFirst: vi.fn(), create: vi.fn() } },
}));

import { db } from "@/lib/db";
import AdminSuppliersPage from "@/app/admin/catalog/suppliers/page";
import { GET as getSuppliers, POST as postSupplier } from "@/app/api/admin/suppliers/route";
import { INACTIVE_SUPPLIER_DUPLICATE_ERROR } from "@/lib/product-errors";

// Cast, not vi.mocked — same reasoning as products.test.ts's `supplier`
// alias: the real Prisma delegate's type is too strict for a hand-written
// mockImplementation taking just `{ where }`.
const supplier = db.supplier as unknown as {
  findMany: Mock;
  count: Mock;
  findFirst: Mock;
  create: Mock;
};

const postSupplierReq = (name: string) =>
  postSupplier(
    new Request("http://t/api/admin/suppliers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    }),
  );

const feature = await loadFeature("features/suppliers.feature");

const ACTIVE = { id: "s1", name: "Kalahari Oyster Cult", active: true };
const INACTIVE = { id: "s2", name: "Ghost Distro", active: false };
const ALL = [ACTIVE, INACTIVE];

describeFeature(feature, ({ Scenario, BeforeEachScenario }) => {
  BeforeEachScenario(() => {
    vi.clearAllMocks();
    supplier.count.mockResolvedValue(ALL.length);
    // Explicit default so a later scenario can't inherit an earlier one's
    // findFirst duplicate-match leak — vi.clearAllMocks() clears call
    // history but not a prior mockResolvedValue() (tasks/lessons.md, 2026-10-18).
    supplier.findFirst.mockResolvedValue(null);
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

  Scenario(
    "Quick-adding a brand-new supplier from the add-product form",
    ({ Given, When, Then }) => {
      let res: Response;

      Given('no supplier named "Kalahari" exists', () => {
        supplier.findFirst.mockResolvedValue(null);
        supplier.create.mockResolvedValue({ id: "s-new", name: "Kalahari", active: true });
      });

      When('the add-product form quick-adds a supplier named "Kalahari"', async () => {
        res = await postSupplierReq("Kalahari");
      });

      Then('a new active supplier named "Kalahari" is created', async () => {
        expect(res.status).toBe(201);
        expect(supplier.create).toHaveBeenCalledWith({ data: { name: "Kalahari" } });
        expect(await res.json()).toMatchObject({ name: "Kalahari", active: true });
      });
    },
  );

  Scenario(
    "Quick-adding a supplier name that matches an existing active supplier",
    ({ Given, When, Then }) => {
      let res: Response;

      Given('an active supplier named "Kalahari" exists', () => {
        supplier.findFirst.mockResolvedValue({ id: "s1", active: true });
      });

      When('the add-product form quick-adds a supplier named "KALAHARI"', async () => {
        res = await postSupplierReq("KALAHARI");
      });

      Then(
        "the quick-add is rejected as already existing, and no new supplier is created",
        async () => {
          expect(res.status).toBe(409);
          expect(await res.json()).toEqual({ error: '"KALAHARI" already exists' });
          expect(supplier.create).not.toHaveBeenCalled();
        },
      );
    },
  );

  Scenario(
    "Quick-adding a supplier name that matches an existing inactive supplier",
    ({ Given, When, Then }) => {
      let res: Response;

      Given('an inactive supplier named "Kalahari" exists', () => {
        supplier.findFirst.mockResolvedValue({ id: "s2", active: false });
      });

      When('the add-product form quick-adds a supplier named "KALAHARI"', async () => {
        res = await postSupplierReq("KALAHARI");
      });

      Then(
        "the quick-add is rejected with the distinct inactive-duplicate message, and no new supplier is created",
        async () => {
          expect(res.status).toBe(409);
          expect(await res.json()).toEqual({ error: INACTIVE_SUPPLIER_DUPLICATE_ERROR });
          expect(supplier.create).not.toHaveBeenCalled();
        },
      );
    },
  );
});
