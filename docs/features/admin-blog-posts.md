# Admin blog posts (CRUD slice 1)

**Status:** Merged to `master` (2026-07-03) · branch `feature/admin-posts`
(commits `9eff832`, `1745cdd`, `233302f`)

First of the Admin CRUD slices. Establishes the Content section IA and the
post management flow.

## What's in place
- **`lib/slug.ts`** — `slugify` (strip diacritics, collapse non-alphanumerics);
  shared with Events (slice 2).
- **`lib/post-input.ts`** — `parsePostInput`: title + body required, status
  DRAFT/PUBLISHED. `slug`, `seoTitle`, and `seoDescription` are optional on
  `PostInput` and only set when their key is present in the request body —
  an absent key means "leave as is" on `PATCH`, the same rule as
  `lib/supplier-input.ts`'s `contact`. When `slug` is present it's still
  slugified with a fallback to the title if it isn't sluggable.
- **API** (auth-gated): `GET/POST /api/admin/posts`, `GET/PATCH/DELETE /[id]`.
  `publishedAt` is stamped the first time a post goes live and preserved
  thereafter; missing record → 404.
  - **Create:** when the request omits `slug` (the normal case — the admin
    form no longer collects it), the route derives one from the title. If
    that slug is already taken, it appends `-2`, `-3`, … until one is free
    (checked before the `create`, bounded at `-1000` as a sanity cap); a
    `P2002` from a genuine race between the check and the create still maps
    to 409. An unsluggable title (e.g. all punctuation) still 400s before
    any of that — there's no title to derive a slug from.
  - **Edit:** `slug` is never recomputed from the title — a `PATCH` that
    omits the key (the normal case) leaves the existing slug untouched, so
    public post URLs stay stable across edits. Same for `seoTitle` and
    `seoDescription`: omitted means unchanged, not cleared.
- **UI:** `AdminSubNav` (reusable section sub-nav) + Content section layout;
  `/admin/content/posts` list (status badge, publish/unpublish toggle,
  two-click delete); `new` + `[id]/edit` form pages; `PostForm` client
  component. `PostForm` collects only title, body, cover image, and status —
  slug, SEO title, and SEO description were removed from the create/edit
  screen (2026-12-29): the data isn't deleted or migrated away, it's just no
  longer editable there. A post's own page already falls back to its title
  and a body excerpt when these are unset (see `docs/features/public-blog.md`
  and `docs/features/seo-sitemap.md`), so removing the fields doesn't change
  what the public site shows for any post that never had them customized,
  and the "absent means unchanged" rule above means a post that already had
  a custom slug or SEO text keeps it across future edits.

## IA decision
Admin nav has three sections; this slice populates **Content** (Blog posts;
Events next). **Settings** will hold opening hours, notices, subscribers, want
list, users.

## Tests & verification
- **108 tests** (Vitest): slugify, parsePostInput (incl. slug fallback), all
  post routes (list/create/publish-stamp/409/404/delete), list-page render.
- `tsc`/`lint`/`build` clean; pre-commit hook green.
- **Live end-to-end (real Postgres):** unauth API → 401; create PUBLISHED →
  201 with derived slug + stamped publishedAt; duplicate slug → 409;
  unpublish → 200; delete → 200.

## Code-review fix (`233302f`)
- Slug fallback: a garbage explicit slug no longer blocks a save when the
  title yields a valid slug.

## Slug/SEO fields removed from the form (2026-12-29)
Removed the Slug, SEO title, and SEO description inputs from `PostForm` (no
schema change, no data deleted). Required the `PostInput` interface change
described above (absent key ≠ clear) so an edit that no longer sends these
keys doesn't wipe them. Tests added: `lib/post-input.test.ts` (slug/SEO left
`undefined` when their keys are absent — split out of the old "derives a slug
from the title" test, since deriving is now the POST route's job, not the
parser's); `posts.test.ts` (POST appends `-2`/`-3` on a title collision,
still 400s on an unsluggable title without checking for a collision; PATCH
proves slug/seoTitle/seoDescription survive an update that omits them, and
that changing only the title never touches the slug); `PostForm.test.tsx`
(asserts the three fields no longer render — a deliberate shrink of that
test, not a regression).

## Known gaps / not done (noted, not fixed — proportionate to shop-blog scale)
- Publish toggle re-sends the full post via PATCH and ships each post's body to
  the client for the list row; a status-only publish endpoint would be leaner.
- Posts list uses an unbounded findMany (fine for a shop blog; the catalog is
  paginated if the blog ever grows).
- No public blog rendering yet (that's a separate public-pages task).
