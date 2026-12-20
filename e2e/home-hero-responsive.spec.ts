import { test, expect } from "@playwright/test";

// Responsive check for the home hero banner (docs/features/public-home.md).
// Locale-independent: selects by data-testid, never by visible copy.
const VIEWPORTS = [
  { label: "mobile-390x844", width: 390, height: 844 },
  { label: "mobile-360x740", width: 360, height: 740 },
  { label: "tablet-768x1024", width: 768, height: 1024 },
];

for (const { label, width, height } of VIEWPORTS) {
  test(`hero banner renders on the home page at ${label}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");

    const banner = page.getByTestId("hero-banner");
    await expect(banner).toBeVisible();

    await page.screenshot({
      path: `test-results/hero-responsive/${label}.png`,
      fullPage: true,
    });
  });
}

test("at the 390px viewport, the hero banner fits the viewport and the page has no horizontal overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  const banner = page.getByTestId("hero-banner");
  await expect(banner).toBeVisible();

  const box = await banner.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeLessThanOrEqual(390);

  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
});
