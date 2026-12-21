# Public Home page

**Status:** branch `feature/public-home` — merged to `master` (2026-07-04). Final page
of the public-site build.

## Summary
`/` — the front door: a hero carrying the "Pirate Signal" identity, a Just In section
of the 100 latest arrivals, a blog teaser, and a visit panel.

## What's in place
- **`lib/catalog.ts` → `getLatestProducts(limit = 100)`:** newest-first, in-stock only,
  with the shared catalog include. Tested.
- **Hero:** the `public/hero-banner.jpg` colour banner above the heading
  (`next/image`, `src="/hero-banner.jpg"`, `data-testid="hero-banner"`,
  668×300 intrinsic, `priority`, no filter — unlike the header's
  `public/logo.png` mark (`docs/features/header-logo.md`), this is a
  different, full-colour source image (downloaded from
  `antenne-tilburg.nl/graphs/Antenne_Tilburg_logo.jpg`, the old site's own
  home-page banner) and renders with its own colours untouched). The whole
  hero column (banner, heading, tagline, intro, CTAs) is centred (`mx-auto
  flex flex-col items-center text-center`, buttons row `justify-center`);
  the intro paragraph keeps its own `max-w-prose` so it doesn't stretch
  edge-to-edge under the wider banner. The section's own top padding is
  trimmed (`pt-0 sm:pt-2`, was a flat `pt-6`) — less on small screens than
  on `sm:` and up, so the banner sits closer to the header on a phone
  without changing the desktop/tablet gap — and the banner carries its own
  `mb-6` below it (text block below uses its own nested `space-y-4`) so
  there's a bit more breathing room before the heading than the uniform
  rhythm used to give it.
  - **Verified not upscaled at any viewport**: measured the rendered
    `[data-testid="hero-banner"]` element directly (Playwright
    `boundingBox()` vs `naturalWidth`/`naturalHeight`) rather than trusting
    the CSS alone — at 1440px and wider the banner renders at exactly
    668×300 (its native size, 1:1); narrower than that it shrinks
    proportionally (468px at a 500px viewport, 358px at 390px); it never
    exceeds 668px.
  - **Display width is capped at the image's own native 668px, not the
    ~1000px originally asked for.** Upscaling a 668px source past its own
    resolution would blur it, so the ask was to flag this rather than
    silently upscale — flagged, and capped at native size
    (`max-w-[668px]`) instead.
  - 668px native width is still under the ~800px a 400px display needed for
    a crisp 2x/retina render at the *smaller* size used before this change;
    at the current, larger ~668px display size the gap to crisp-at-2x is
    correspondingly bigger (would need ~1336px native) — soft-but-acceptable
    on inspection, not pixelated; no higher-res source was available at the
    same URL.
  - **The separate genre-static text field (below) was removed from this
    page only**, because the banner already carries its own baked-in
    word-cloud texture — rendering both stacked them into a cluttered
    double texture (confirmed, then fixed, in-browser). See DESIGN.md's
    "Genre-Static Field" entry for the current status of that motif.
  - **The banner's own near-black background was a visible box** against
    the page's `#0A0B0D` canvas at first. Sampled with `sharp` (raw pixel
    read, not a visual guess): the image's single most common pixel is
    pure `(0, 0, 0)` (~18% of all pixels), but it's JPEG-noisy, not a flat
    fill — corner/edge patches range roughly 0–50 per channel, with a
    faint blue-ish cast from the compressed word-cloud texture bleeding
    into the "background." Fix: a wrapper `<div>` sized to exactly the
    image's own box (`w-full max-w-[668px] bg-black`, image `className="block
    h-auto w-full"` inside it) gets `bg-black`, so the edge disappears
    into a flat black that then blends into the canvas — scoped tightly to
    the image's footprint, not the whole hero `<section>`: an earlier
    attempt at colouring the *whole section* created a new, worse seam
    against the header above and "Just In" below, which is why it's scoped
    this narrowly. No `mask-image` gradient was needed on top of this —
    checked at high zoom in-browser, no residual edge visible.
- **Just In:** the 100 latest arrivals (`createdAt` desc, **no pagination**, per the
  brief) in a two-column list, each row linking to `/stock/[id]` with a "New" badge for
  in-window arrivals and an "All stock →" link. Empty-state when the catalogue is bare.
- **From the blog:** the 3 latest published posts (mono date + title), "All posts →".
- **Visit panel:** address + a link to `/visit`.

## Design decisions
- The Just In "New" badge still uses the 30-day `isJustIn` window; the *section* is the
  100-latest list. Two different signals, deliberately (the home section is recency; the
  badge is "arrived recently").

## Tests & verification
- **`app/(public)/page.test.tsx`** (13 tests): `getLatestProducts` (in-stock,
  newest-first, limit + default); home renders the hero banner, Just In
  linking to products, requests 100, teases blog posts linking to each, links
  to stock/blog/visit, and survives an empty catalogue. `tsc` + lint clean.
- **`e2e/home-hero-responsive.spec.ts`** (Playwright, locale-independent —
  selects `[data-testid="hero-banner"]`, never visible copy): at each of
  390×844, 360×740 and 768×1024 (tablet) — a real screenshot, plus the
  banner is visible, its rendered width is ≤ that viewport's width, and
  `document.documentElement.scrollWidth <= clientWidth` (no horizontal
  overflow). Runs alongside the existing `e2e/admin-add-product.spec.ts` in
  the same `e2e-smoke` CI job — no config changes needed, `playwright.config.ts`'s
  `testDir: "./e2e"` already picks up every spec there.
- **`app/(public)/page.test.tsx`'s hero assertion is unchanged this round**
  (still checks `src`/accessible name) — only layout classes moved
  (centring, the width cap), and per the Testing Philosophy those aren't
  asserted either way, so there was nothing to flag.
- **Live:** hero banner, Just In grid with prices + New badges, blog teaser and visit
  panel all render on the black canvas; checked at desktop, 390px, 360px and 768px
  widths in-browser, no visible background box, no horizontal overflow, and the
  Browse/Plan-your-visit buttons stay centred and on one row at all three.
