-- Accelerates lib/word-start-search.ts's searchIdsByWordStart for the
-- Artiesten and Labels comboboxes (word-start matching, case/accent/
-- punctuation-insensitive). Hand-written, not `prisma migrate dev
-- --create-only`'s raw output — same gotcha documented in
-- docs/features/fuzzy-search.md: search_vector is a GENERATED column and
-- the existing trigram indexes are raw SQL, neither representable in
-- schema.prisma, so a generated migration would try to drop both.
--
-- Two expression indexes per table (Artist, Label), one per comparison
-- form the query actually uses:
--   "padded"   = ' ' || <every run of non letter/digit collapsed to a
--                 single space> || ' '   (word-start AND-matching)
--   "stripped" = <every separator removed entirely>                 (the
--                 additive "typed text, stripped, is a prefix of the
--                 name, stripped" rule, and the exact/starts-with rank)
--
-- The accent-fold pair below (31 characters each, position-for-position)
-- must stay byte-for-byte identical to lib/word-start-search.ts's
-- ACCENT_FROM/ACCENT_TO — Postgres only recognizes an expression index as
-- usable when the query's own expression parses to the exact same tree,
-- and translate()'s two string arguments are part of that tree. If that
-- map ever changes, add a new migration with the updated literals; an
-- index on the old expression just stops being used (not wrong, just
-- dead weight) until it's dropped.
--
-- Measured against a 40k+-row scratch Artist table (read-only numbers,
-- never against a real database): without these indexes, every query
-- costs ~300-500ms uniformly (full scan either way). With them, after an
-- ANALYZE, realistic queries (3+ letters) run in 0-2ms; the pathological
-- single-letter worst case ("a", matching roughly half the table) is
-- unchanged, since the planner correctly falls back to a sequential scan
-- for that one case on its own rather than using the index.

CREATE INDEX "Artist_name_wordstart_padded_trgm_idx" ON "Artist"
  USING GIN ((' ' || trim(regexp_replace(translate(lower(name), 'àáâãäåèéêëìíîïòóôõöøœùúûüýÿñçšž', 'aaaaaaeeeeiiiiooooooouuuuyyncsz'), '[^[:alnum:]]+', ' ', 'g')) || ' ') gin_trgm_ops);

CREATE INDEX "Artist_name_wordstart_stripped_trgm_idx" ON "Artist"
  USING GIN ((regexp_replace(translate(lower(name), 'àáâãäåèéêëìíîïòóôõöøœùúûüýÿñçšž', 'aaaaaaeeeeiiiiooooooouuuuyyncsz'), '[^[:alnum:]]+', '', 'g')) gin_trgm_ops);

CREATE INDEX "Label_name_wordstart_padded_trgm_idx" ON "Label"
  USING GIN ((' ' || trim(regexp_replace(translate(lower(name), 'àáâãäåèéêëìíîïòóôõöøœùúûüýÿñçšž', 'aaaaaaeeeeiiiiooooooouuuuyyncsz'), '[^[:alnum:]]+', ' ', 'g')) || ' ') gin_trgm_ops);

CREATE INDEX "Label_name_wordstart_stripped_trgm_idx" ON "Label"
  USING GIN ((regexp_replace(translate(lower(name), 'àáâãäåèéêëìíîïòóôõöøœùúûüýÿñçšž', 'aaaaaaeeeeiiiiooooooouuuuyyncsz'), '[^[:alnum:]]+', '', 'g')) gin_trgm_ops);

-- Fresh indexes have no statistics yet — without this, the planner could
-- make the same misjudgement the scale measurement above caught (using
-- the index for a near-universal single-letter query, which is slower
-- than a sequential scan) until autovacuum's own ANALYZE eventually runs.
ANALYZE "Artist";
ANALYZE "Label";
