import { test, expect, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

import { assertScratchDatabase } from "@/lib/assert-scratch-database";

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

// Quick-add a new option by name and wait for the real POST to that
// endpoint to resolve before returning — Combobox's quick-add is
// asynchronous (POST, then onChange once it resolves), so moving on
// (filling the next field, or Save) before this settles risks submitting
// with that field still empty, a flaky failure only surfacing much later
// as a missing-field validation error.
async function quickAdd(
  page: Page,
  fieldId: string,
  name: string,
  endpoint: string,
  via: "click" | "enter" = "click",
) {
  const input = page.locator(`#${fieldId}`);
  await input.click();
  // Set up before fill() triggers it — the debounced GET for this exact
  // query, so "enter" below can wait for the real search to resolve, not
  // just for the quick-add row's optimistic first render (see below). Only
  // created for "enter": left dangling and never awaited for "click", an
  // unresolved waitForResponse can still be pending when the test ends,
  // surfacing as an unrelated "Test ended" failure at a later call site.
  const searched =
    via === "enter"
      ? page.waitForResponse(
          (res) =>
            res.url().includes(endpoint) &&
            res.request().method() === "GET" &&
            res.url().includes(`q=${encodeURIComponent(name)}`),
        )
      : null;
  await input.fill(name);
  const created = page.waitForResponse(
    (res) => res.url().includes(endpoint) && res.request().method() === "POST",
  );
  if (via === "enter") {
    // The quick-add row renders as soon as `items` has no local match —
    // true even before the debounced search for this query has actually
    // resolved (found by running this spec for real: the row was already
    // visible, but Enter still no-op'd against components/ui/Combobox.tsx's
    // searchPending guard, because the real 200ms debounce hadn't settled
    // yet). Waiting for the GET response itself, not just the row, is what
    // actually clears that guard.
    await searched;
    // Scoped to this field's own listbox (via aria-controls) rather than
    // matched by text: the row's wording is locale-dependent (admin.locale
    // — "+ Add ..." vs "+ ... toevoegen", see ProductForm.tsx), so a
    // data-testid is the only selector that works regardless of the signed
    // -in admin's locale.
    const listboxId = await input.getAttribute("aria-controls");
    await page.locator(`#${listboxId}`).getByTestId("combobox-quick-add").waitFor();
    await input.press("Enter");
  } else {
    await page.getByRole("option").filter({ hasText: name }).click();
  }
  await created;
}

test("logs in, saves a product with a supplier, and keeps the supplier filled after save and reload", async ({
  page,
}) => {
  // Refuse to run against anything that doesn't look disposable by name —
  // this spec creates real rows and leaves them behind; pointing the
  // wrong DATABASE_URL at it (a real dev or prod database) must fail
  // loudly, not quietly write fixtures there.
  assertScratchDatabase(process.env.DATABASE_URL);

  // Supplier quick-add now works too (2026-12-29, see
  // docs/features/supplier-active-status.md), but this fixture is still
  // seeded directly rather than through the UI — simplest way to keep this
  // spec's existing shape unchanged. DATABASE_URL is the same env var the
  // app itself reads, so this always targets whatever database this run
  // (CI container or a local scratch DB) is actually pointed at.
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

  // --- Fill the required fields, in the form's own order (Leverancier,
  // Label, Catalogusnummer, Artiesten, Titel, Formaat, Genres, Conditie,
  // Prijs, Aantal) — cosmetic (Playwright fills by id regardless of DOM
  // order), kept faithful to the real tab order on purpose. ---

  // Supplier: search for the fixture by name and wait on the real
  // debounced network response for *that exact query*, never on keystroke
  // timing or just any suppliers request — Combobox also fires its own
  // unfiltered (empty-query) search on focus, which would otherwise race
  // this one and resolve first, exactly the kind of flakiness this is
  // meant to avoid.
  const supplierInput = page.locator("#supplier");
  await supplierInput.click();
  const supplierSearch = page.waitForResponse((res) => {
    if (!res.url().includes("/api/admin/suppliers") || res.request().method() !== "GET") {
      return false;
    }
    return new URL(res.url()).searchParams.get("q") === supplierName;
  });
  await supplierInput.fill(supplierName);
  await supplierSearch;
  await page.getByRole("option").filter({ hasText: supplierName }).click();
  await expect(supplierInput).toHaveValue(supplierName);

  await quickAdd(page, "label", labelName, "/api/admin/labels");

  // --- Catalogue number: typed lowercase, forced to capitals as you type,
  // caret stays where a mid-string insertion landed, not jumping to the
  // end (DJ DMDN requirement — see
  // components/ui/use-caret-preserving-uppercase.ts). A real-browser check,
  // not just the jsdom-based ProductForm.test.tsx coverage, since caret
  // restoration is exactly the kind of behavior jsdom can get subtly wrong. ---
  const catalogNumberInput = page.locator("#catalog-number");
  await catalogNumberInput.pressSequentially("zr001");
  await catalogNumberInput.evaluate((el) => (el as HTMLInputElement).setSelectionRange(2, 2));
  await catalogNumberInput.pressSequentially("-");
  await expect(catalogNumberInput).toHaveValue("ZR-001");
  const catalogNumberCaret = await catalogNumberInput.evaluate(
    (el) => (el as HTMLInputElement).selectionStart,
  );
  expect(catalogNumberCaret).toBe(3);

  // Artist/Genre: quick-add via the real POST endpoints rather than
  // depending on seed data (see the quickAdd helper above).
  await quickAdd(page, "artists", artistName, "/api/admin/artists", "enter");
  // Enter-to-create (same path as clicking "+ Add") still runs through
  // MultiCombobox's forceCapitals for Artists — the chip shows the name
  // in capitals, not as typed. Asserted on the chip's own visible text
  // (not the remove button's aria-label, which is locale-translated —
  // "Verwijder ..." in Dutch — and would make this depend on the admin's
  // locale rather than the behavior under test) via a case-sensitive
  // regex: a plain-string getByText match is case-insensitive by default
  // in Playwright, which would pass identically whether forceCapitals ran
  // or not, since artistName itself contains no characters that differ
  // only by case-insensitivity from a human's eye but WOULD still differ
  // under strict case comparison. `exact: true` can't be used instead —
  // the chip's <li> combines the name text with sibling button text, so
  // no single element's full text equals exactly the artist name.
  await expect(
    page.getByText(new RegExp(artistName.toUpperCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))),
  ).toBeVisible();

  await page.locator("#product-title").fill(title);

  // Product Type is left alone — the page server-pre-fills it from the
  // seeded `12"` format (app/admin/catalog/new/page.tsx's
  // DEFAULT_PRODUCT_TYPE_NAME), so there's nothing to pick here.

  await quickAdd(page, "genres", genreName, "/api/admin/genres");

  await page.locator("#price").fill("19.99");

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
