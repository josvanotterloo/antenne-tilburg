# Header nav active state (red, not the signal underline)

**Status:** merged to `master` (2026-12-21).

## Summary
The public header nav (`components/layout/SiteHeader.tsx`) already marked the
current page — `aria-current="page"` plus a Signal (indigo) underline and
white text. This changes the *colour* of that existing mechanism to red, on
explicit request; no second active-state system was added.

## What's in place
- **`isActive(pathname, href)`** (now exported, unit-tested): unchanged exact-
  and Home-match behaviour, but the sub-path match is now bounded by a `/` —
  `pathname === href || pathname.startsWith(\`${href}/\`)` instead of a bare
  `startsWith`. A bare `startsWith` would have lit up `/blog` for a
  hypothetical `/blogpost` route; bounding it to a slash fixes that false
  positive while still matching `/blog/some-post` and a trailing-slash
  `/blog/`. Home (`/`) still matches only the exact root path.
- **No locale/i18n routing exists on the public site** (checked
  `next.config.mjs` — no `i18n` config; there is no `middleware.ts` file at
  all), so `usePathname()`'s value needs no prefix-stripping before
  comparison.
- **No separate mobile nav** — the same `<nav>` wraps via `flex-wrap` at
  narrow widths (verified at 390px, see Tests below); there is no drawer/
  overlay component to change separately. (DESIGN.md's Navigation section
  describes a full-screen overlay for mobile that was never built — this is
  a pre-existing doc/code gap, not something this change introduces or
  fixes.)
- **Colour:** `#D1574F`, a muted brick-red — chosen because DESIGN.md defines
  no red token (its "One Signal Rule" keeps the muted-indigo Signal as the
  interface's only hue; this is a deliberate, explicitly-requested exception,
  not a new general-purpose token). Contrast against the Canvas background
  (`#0A0B0D`) is **≈4.86:1** (WCAG AA text floor is 4.5:1), a margin similar
  to Signal's own ≈5.1:1 — verified by computing relative luminance per the
  WCAG formula, not eyeballed. Tailwind's own `red-400` (already used for
  error text throughout `/admin`) was considered and rejected: at ≈7.1:1 it
  clears the floor more easily, but it reads as a brighter, more saturated
  alert red than the rest of the storefront's deliberately muted palette.
- **Underline kept, recoloured** (was `border-signal`, now
  `border-[#D1574F]`) rather than dropped — a redundant non-colour position
  cue alongside `aria-current`, which is better for colour-blind/low-vision
  users than colour alone, at the cost of one more line matching the colour
  swap. Both are arbitrary-value Tailwind classes (`text-[#D1574F]`), not a
  new `tailwind.config.ts` token — keeps this a flagged one-off rather than
  formalising a second brand hue.
- **Hover/focus unaffected:** inactive items keep their existing
  `hover:text-ink` class untouched; focus is the global `.site-dark
  :focus-visible` rule in `app/globals.css`, which isn't scoped to the active/
  inactive branch and so was never at risk.

## Tests & verification
- **`components/layout/SiteHeader.test.tsx`:** `isActive` unit-tested
  directly (exact, bounded sub-path, the false-positive-prefix case, Home,
  trailing slash); two component tests assert `aria-current="page"` on the
  right link only, for the root path and a blog-post sub-path. The `next/
  link` mock now forwards rest props (previously only `href`/`children` —
  it would have swallowed `aria-current`, same fix as `stock-nav.md`'s).
- **`e2e/header-nav-active-state.spec.ts`** (Playwright, locale-independent —
  selects `header nav a[href="..."]`, never label text): Home current on `/`
  and no other item is; Blog current on `/blog`; Blog stays current on a
  real blog post's sub-path (skips itself if the catalogue has no published
  post to follow).
- **Live, real screenshots** (desktop 1440px and 390px mobile emulation):
  Home red on `/`, Blog red on `/blog`, inactive items unchanged
  (`text-ink-muted`, hover still works), confirmed at both widths — the
  mobile nav is the same markup, just wrapped.
