# Word-start search for the Artiesten and Labels comboboxes

The Artiesten and Labels comboboxes in the admin product form used to match
on a plain substring (`name ILIKE '%q%'`), same as every other reference
combobox (see `docs/features/reference-typeahead.md`). That let `sj` match
`DSJEFF` — any fragment anywhere in the name counted. These two fields now
match only at the start of a word.

## Matching rule

- A "word" is a maximal run of letters/digits (Unicode-aware — any script,
  not only ASCII); everything else (space, `&`, `.`, `-`, `/`, `+`, `,`,
  `'`, parentheses, …) is a separator and is dropped.
- Case and a fixed set of common Latin accented letters are folded before
  comparing (see `ACCENT_MAP` in `lib/word-start-search.ts`).
- A typed word matches if it is a **prefix of some word** in the name — `mi`
  matches `Mills`, but `sj` is not a prefix of `DSJEFF`'s one word, so it
  doesn't match.
- Every typed word must match some word in the name, in any order — `jeff
  mi` and `mills jeff` both find "Jeff Mills".
- Additive rule: the typed text with **all** separators removed is also
  allowed to match as a prefix of the name with all separators removed.
  This catches cases where the name's own punctuation splits it into more
  words than the query implies — `lfo` finds `L.F.O.` (which tokenizes into
  three one-letter words that `lfo` could never prefix-match word-by-word),
  `obrien` finds `O'BRIEN`, `jeanmi` finds `JEAN-MICHEL JARRE`. `sj` still
  does not match `DSJEFF` under this rule either — stripped, `DSJEFF` is
  `dsjeff`, and `sj` is not its prefix.
- A query with no letter or digit at all (`""`, `"-"`, `"..."`) is blank:
  identical to no query — the unfiltered, alphabetical, capped-at-20 list.
- Ordering among matches: normalized-exact match first, then
  normalized-starts-with, then everything else — each group alphabetical.
  Capped at 20, same limit as before.
- No fuzzy/typo tolerance — this is strict word-start matching. (There
  never was any in the typeahead search; the separate "did you mean" hint
  in `lib/artist-fuzzy-match.ts` only runs after a successful create, not
  here.)

## Scope

Only **Artiesten** (`app/api/admin/artists/route.ts`) and **Labels**
(`app/api/admin/labels/route.ts`) changed. Genres and Product Types share
`lib/reference-crud.ts`'s generic `GET` handler that Artist's `GET` used to
use — they keep that plain-substring behaviour, unchanged. Suppliers has
its own, separate plain-substring `GET` and was out of scope too.

## Implementation

`lib/word-start-search.ts` is the shared module:

- `extractWords`, `matchesAllWordStarts`, `isWordStartMatch`, `rankOf` — the
  pure matching/ranking primitives, each exercised directly in
  `lib/word-start-search.test.ts` against every example above.
- `searchByWordStart` — an in-memory reference implementation, used only by
  tests and the scale script, never by a route.
- `searchIdsByWordStart(table, rawQuery, limit)` — the production path. One
  `$queryRaw` call, filtering/ordering/capping entirely in SQL (never pulls
  an unbounded id array through Prisma — the same bug class fixed for
  catalog search, see `docs/features/fuzzy-search.md`'s own history).
  Returns `[]` without touching the database for a blank query; the two
  routes branch on that themselves to mean "show the unfiltered default
  list," not "zero results."

The accent-fold map (`ACCENT_MAP`) is read-only census-driven: it covers
exactly the accented letters found by querying `antenne_tilburg`'s real
`Artist`/`Label` names for characters outside `[a-z0-9 ]` (read-only; no
write ever touched that database for this feature). A handful of mojibake
artifacts from pre-existing corrupted Cyrillic/Arabic data (stray `ð`/`Ð`)
were deliberately left unmapped — out of scope, pre-existing bad data, not
something an accent fold should paper over. Genuinely non-Latin names
(Cyrillic, CJK, …) need no map entry at all: both the JS side
(`/[\p{L}\p{N}]+/gu`) and the SQL side (Postgres's `[[:alnum:]]` POSIX
class, confirmed empirically to classify them correctly) are Unicode-aware,
so those names stay searchable by their own letters.

## Performance at scale

Measured against `antenne_tilburg_scale_scratch` (never against the real
database) with 80,000+ `Artist` rows. Two designs were tried:

1. **Normalize once per row, via `MATERIALIZED` CTEs.** Every query —
   realistic or not — cost ~300-500ms uniformly, because materializing
   forces a full scan and transform of every row before any filtering can
   happen, which also makes the query un-indexable: no index can ever be
   pushed into a materialized CTE.
2. **Plain (non-materialized) CTEs, plus a GIN trigram expression index on
   the same folded expression** (`prisma/migrations/
   20261215160000_word_start_search_trgm`, one index per comparison form,
   per table). Realistic queries (3+ letters) dropped to 0-2ms. The
   pathological single-letter worst case (`a`, matching roughly half the
   table) costs the same ~300-400ms as before — Postgres's planner
   correctly falls back to a sequential scan for that one case once it has
   real statistics (the migration runs an explicit `ANALYZE`; without it, a
   fresh index can be mis-chosen for exactly this case, see
   `tasks/lessons.md`, 2026-12-15c).

Design 2 shipped. `scripts/verify-word-start-search-scale.ts` reproduces
both the correctness checks and the timing.

## Tests

- `lib/word-start-search.test.ts` — every matching/ranking example above,
  plus the SQL-shape checks (one `LIKE` condition per word, the
  stripped-prefix `OR`, a bound `LIMIT`, defensive `%`/`_` escaping).
- `app/api/admin/artists/route.test.ts`, `.../labels/route.test.ts` — route
  wiring: blank query (unfiltered list, `searchIdsByWordStart` never
  called), a real query (hydrate by id, re-sorted into the already-ranked
  order), no match, 401.
- `lib/combobox-match.test.ts` — a regression test pinning that
  Enter-to-create still finds an exact match that isn't first in the
  (now ranked, not always alphabetical) results array.
- `features/admin-product.feature` — one end-to-end scenario: searching
  Artiesten for "jeff" finds "JEFF MILLS" and "SURGEON & JEFF MILLS" but
  not "DSJEFF".
- `scripts/verify-word-start-search-scale.ts` — real function, real
  80,000+-row table, every example above plus timing (never run against
  `antenne_tilburg`).
