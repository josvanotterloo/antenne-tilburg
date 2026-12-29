# Admin artist catalog page

Clicking an artist's name anywhere in the admin catalog list opens
`/admin/catalog/artists/[id]`: that artist's own products, in the same
table as the catalog list, with the same in-stock toggle. Admin-only —
there is no public equivalent (see `docs/features/clickable-artist-label.md`
for the superseded public version this deliberately doesn't repeat).

## Finding a compilation's real contributors

A Various Artists product's only `ProductArtist` link is to the single
shared "VARIOUS ARTISTS" entity (`lib/resolve-artists.ts`) — its real
contributors live only in the free-text `contents` field (comma-separated,
forced to capitals; see `docs/features/various-artists-compilations.md`).
No schema change, no form change, no backfill: the artist page's query
matches a product either way —

1. a real `ProductArtist` link to this artist, or
2. the product is Various Artists and `contents`, split on commas and
   trimmed, contains a whole entry equal to this artist's name
   (case-insensitive, at most one trailing period ignored on either side
   — admins often end the list with a period, and some artist names end
   in one, e.g. "V.U.L.V.A."). A collaboration entry
   ("DJ OPTIV & RYME TYME") is never split further — `&`/`VS` inside one
   entry is part of that entry's name, not a separator.

Both OR'd in a single query (`lib/catalog.ts`'s `getArtistCatalogPage`),
not a `UNION` of two: both shapes measured well under 100ms at 8,200
seeded Various Artists rows, and the single-query form composes more
simply with the existing count/pagination/in-stock pattern. See
`scripts/verify-artist-page-scale.ts` for the real-database proof and
timings; re-run it if the catalog ever grows enough to make this worth
revisiting.

Matching is exact string equality after splitting, never `ILIKE` — a name
containing `%`, `_` or other pattern characters can't act as a wildcard.

## The catalog list's Artiest column

Each real linked artist is its own link, joined "/" for a multi-artist
product. A Various Artists row links its own shared entity, then — if
`contents` is filled — shows each contributor after it in parentheses,
linked when the name matches an existing Artist (via
`resolveContentsArtistLinks`, the exact same normalization as the match
above), plain text otherwise. Resolution is bounded to the current page's
rows (at most ~50 products' worth of names, one bulk query) — never a
lookup over the whole catalog.

## Known gap

366 Various Artists products in production have an empty `contents`
field (old-shop import data) — they appear on no artist's page until
someone fills it in. See `docs/go-live-checklist.md`.

## Route

- `app/admin/catalog/artists/[id]/page.tsx` — 404s via `notFound()` on an
  unknown id. `?instock=false` includes out-of-stock products, same
  convention and default as `/admin/catalog`. `?from=<catalog URL>`,
  set by every artist link on the catalog list, drives the back link so
  it returns to exactly the search/filter state the admin left; absent
  when reached from within the artist page itself (e.g. a contributor
  link), which defaults back to the plain catalog. No search box —
  out of scope by decision.
- `components/admin/CatalogProductList.tsx` — the product table and
  pagination, shared with `/admin/catalog` (see
  `docs/features/admin-catalog-rows.md`).

## Tests

- `lib/catalog.test.ts` — `getArtistCatalogPage`'s SQL shape (join +
  contents-text match, in-stock filter, pagination, exact-equality, the
  escaped-trailing-period regex), `splitContentsEntries`,
  `resolveContentsArtistLinks`, `resolveContentsArtistLinksForProducts`.
- `app/admin/catalog/artists/[id]/artist-page.test.tsx` — heading, count,
  the table, the in-stock toggle, 404 on an unknown id, the `?from=` back
  link (present and absent), the artist-specific empty state, no search
  box.
- `app/admin/catalog/catalog.test.tsx`'s "per-artist links" group — links
  on the catalog list itself.
- `scripts/verify-artist-page-scale.ts` — real-database proof: a full
  match, no match, the collaboration-whole-entry rule, the trailing-
  period case, an empty `contents` matching nothing, and timings.
