import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

// First-version smoke test for the Add Product journey (see
// docs/features/e2e-smoke-test.md). Scope: login, save a product with a
// supplier, supplier still filled after save (no reload), reload keeps it.
// The dangling-supplier notice is deliberately out of scope — it's already
// covered by ProductForm.test.tsx's component test, at a faster, less
// flaky layer.

const SHOP_ADMIN_EMAIL = process.env.SEED_ADMIN_SHOP_EMAIL?.trim() || "shop@antenne-tilburg.nl";
const SHOP_ADMIN_PASSWORD = process.env.SEED_ADMIN_SHOP_PASSWORD?.trim();

if (!SHOP_ADMIN_PASSWORD) {
  throw new Error(
    "SEED_ADMIN_SHOP_PASSWORD must be set to run this spec (the same value " +
      "passed to `npm run db:seed` for the database this run targets).",
  );
}

test("logs in, saves a product with a supplier, and keeps the supplier filled after save and reload", async ({
  page,
}) => {
  // The one fixture this spec can't create through the UI: Supplier's
  // Combobox has allowCreate={false} (no quick-add affordance), so it's
  // seeded directly, the same way prisma/seed.ts seeds everything else.
  // DATABASE_URL is the same env var the app itself reads, so this always
  // targets whatever database this run (CI container or a local scratch
  // DB) is actually pointed at.
  const prisma = new PrismaClient();
  const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const supplierName = `E2E Supplier ${runId}`;
  const artistName = `E2E Artist ${runId}`;
  const labelName = `E2E Label ${runId}`;
  const genreName = `E2E Genre ${runId}`;
  const title = `E2E Product ${runId}`;

  try {
    await prisma.supplier.create({ data: { name: supplierName } });
  } finally {
    await prisma.$disconnect();
  }

  // --- Log in as the seeded shop admin ---
  await page.goto("/admin/login");
  await page.locator("#email").fill(SHOP_ADMIN_EMAIL);
  await page.locator("#password").fill(SHOP_ADMIN_PASSWORD);
  await page.getByTestId("admin-login-submit").click();
  // /admin redirects straight to Add Product — see app/admin/page.tsx.
  await page.waitForURL("**/admin/catalog/new");

  // --- Fill the required fields ---
  // Artist (quick-add via MultiCombobox — exercises the real
  // POST /api/admin/artists endpoint rather than depending on seed data).
  await page.locator("#artists").click();
  await page.locator("#artists").fill(artistName);
  await page.getByRole("option").filter({ hasText: artistName }).click();

  await page.locator("#product-title").fill(title);

  // Label (quick-add via single-select Combobox).
  await page.locator("#label").click();
  await page.locator("#label").fill(labelName);
  await page.getByRole("option").filter({ hasText: labelName }).click();

  // Genre (quick-add via MultiCombobox).
  await page.locator("#genres").click();
  await page.locator("#genres").fill(genreName);
  await page.getByRole("option").filter({ hasText: genreName }).click();

  // Product Type is left alone — the page server-pre-fills it from the
  // seeded `12"` format (app/admin/catalog/new/page.tsx's
  // DEFAULT_PRODUCT_TYPE_NAME), so there's nothing to pick here.

  await page.locator("#price").fill("19.99");

  // Supplier: search for the fixture by name and wait on the real
  // debounced network response, never on keystroke timing — the
  // suppliers search has its own flaky-under-real-timers history
  // (see tasks/todo.md's Combobox debounce test entry) that this sidesteps
  // entirely by not depending on timing at all.
  const supplierInput = page.locator("#supplier");
  await supplierInput.click();
  const supplierSearch = page.waitForResponse(
    (res) => res.url().includes("/api/admin/suppliers") && res.request().method() === "GET",
  );
  await supplierInput.fill(supplierName);
  await supplierSearch;
  await page.getByRole("option").filter({ hasText: supplierName }).click();
  await expect(supplierInput).toHaveValue(supplierName);

  // --- Save ---
  await page.getByTestId("product-form-submit").click();
  // The post-save confirmation names the product — waiting for it is the
  // sync point that the create (and the form's reset-to-defaults) has
  // actually completed, before checking what the reset left behind.
  await expect(page.getByRole("status").filter({ hasText: title })).toBeVisible();

  // --- Still filled after save, no reload (the remembered-supplier
  // feature's headline behavior — see docs/features/remember-supplier.md) ---
  await expect(supplierInput).toHaveValue(supplierName);

  // --- Still filled after a reload ---
  await page.reload();
  await expect(page.locator("#supplier")).toHaveValue(supplierName);
});
