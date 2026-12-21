import { test, expect } from "@playwright/test";

// aria-current on the public header nav (docs/features/header-nav-active-state.md).
// Locale-independent: selects by href, never by visible label text.
test("marks Home current on the home page, and no other nav item", async ({ page }) => {
  await page.goto("/");
  const nav = page.locator("header nav");
  await expect(nav.locator('a[href="/"]')).toHaveAttribute("aria-current", "page");
  await expect(nav.locator('a[href="/stock"]')).not.toHaveAttribute("aria-current", "page");
  await expect(nav.locator('a[href="/blog"]')).not.toHaveAttribute("aria-current", "page");
  await expect(nav.locator('a[href="/visit"]')).not.toHaveAttribute("aria-current", "page");
});

test("marks Blog current on /blog, and no other nav item", async ({ page }) => {
  await page.goto("/blog");
  const nav = page.locator("header nav");
  await expect(nav.locator('a[href="/blog"]')).toHaveAttribute("aria-current", "page");
  await expect(nav.locator('a[href="/"]')).not.toHaveAttribute("aria-current", "page");
});

test("keeps Blog current on a blog post sub-path", async ({ page }) => {
  await page.goto("/blog");
  const firstPost = page.locator('main a[href^="/blog/"]').first();
  const hasPost = (await firstPost.count()) > 0;
  test.skip(!hasPost, "no published post to follow in this environment");
  await firstPost.click();
  await expect(page.locator('header nav a[href="/blog"]')).toHaveAttribute(
    "aria-current",
    "page",
  );
});
