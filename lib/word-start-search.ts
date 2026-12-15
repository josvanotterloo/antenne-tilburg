import { Prisma } from "@prisma/client";

import { db } from "@/lib/db";

// Common Western-European combining-accent letters, folded to their plain
// ASCII base so "kolsch" finds "KÖLSCH" and "cafe" finds "CAFÉ". Extended
// 2026-12-15 (ø, œ) after a read-only character census against the real
// antenne_tilburg Artist/Label names (never written to) confirmed they
// actually occur; "œ"→"o" is a lossy single-character approximation (a
// true fold would be the two letters "oe", which translate() in SQL can't
// express — not worth a second SQL mechanism for 6 real occurrences).
// Known, accepted gap: non-decomposing ligature letters not seen in that
// census (æ, ł, đ) aren't mapped — extend this one-to-one if a real name
// needs it, same as ø/œ just were.
//
// A handful of "ð"/"Ð" hits in that same census turned out to be mojibake
// from corrupted Cyrillic/Arabic names (pre-existing bad data, unrelated to
// this feature) — deliberately not mapped. Genuinely non-Latin letters
// (Cyrillic, Greek, CJK, a real Icelandic ð, ...) need no entry here at
// all: extractWords below classifies "letter" with Unicode awareness, so
// they're kept as word characters on their own terms, never stripped as
// separators, without being folded to anything.
const ACCENT_MAP: Record<string, string> = {
  à: "a", á: "a", â: "a", ã: "a", ä: "a", å: "a",
  è: "e", é: "e", ê: "e", ë: "e",
  ì: "i", í: "i", î: "i", ï: "i",
  ò: "o", ó: "o", ô: "o", õ: "o", ö: "o", ø: "o", œ: "o",
  ù: "u", ú: "u", û: "u", ü: "u",
  ý: "y", ÿ: "y",
  ñ: "n",
  ç: "c",
  š: "s",
  ž: "z",
};

// Built from ACCENT_MAP's own keys/values so the JS fold below and the SQL
// translate() call in searchIdsByWordStart can never drift apart — both
// read the literal same mapping, never two independently-maintained lists.
export const ACCENT_FROM = Object.keys(ACCENT_MAP).join("");
export const ACCENT_TO = Object.values(ACCENT_MAP).join("");
const ACCENT_PATTERN = new RegExp(`[${ACCENT_FROM}]`, "g");

function foldAccents(lowercased: string): string {
  return lowercased.replace(ACCENT_PATTERN, (c) => ACCENT_MAP[c]);
}

// Unicode-aware (\p{L}/\p{N}, any script), not ASCII-only [a-z0-9] — a
// Cyrillic/Greek/CJK name must stay searchable by its own letters, not have
// them treated as separators the way punctuation is. Confirmed Postgres's
// [[:alnum:]] POSIX class classifies the same characters as "alnum" on this
// project's server (read-only census against antenne_tilburg, 2026-12-15)
// before mirroring this in SQL below — same classification on both sides,
// not two independently-tuned definitions of "letter or digit".
export function extractWords(raw: string): string[] {
  return foldAccents(raw.toLowerCase()).match(/[\p{L}\p{N}]+/gu) ?? [];
}

function escapeLikeWildcards(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// All typed words must each be a prefix of some word in the name, in any
// order ("jeff mi" and "mills jeff" both match "Jeff Mills").
export function matchesAllWordStarts(
  nameWords: string[],
  queryWords: string[],
): boolean {
  return queryWords.every((w) => nameWords.some((nw) => nw.startsWith(w)));
}

// Second, additive matching rule: the typed text with every separator
// removed is a prefix of the name with every separator removed — catches a
// query that spans what the name's own punctuation splits into separate
// words ("lfo" -> "L.F.O.", "obrien" -> "O'BRIEN", "jeanmi" -> "JEAN-
// MICHEL"), none of which matchesAllWordStarts alone can see, since none of
// a single query word's whole-word candidates ("l", "f", "o" / "o",
// "brien" / "jean", "michel") can themselves be long enough to have the
// query word as a prefix. "sj" must still not match "DSJEFF" — and
// doesn't: "dsjeff" does not start with "sj" either.
export function isWordStartMatch(
  name: string,
  queryWords: string[],
  queryStripped: string,
): boolean {
  const nameWords = extractWords(name);
  return (
    matchesAllWordStarts(nameWords, queryWords) ||
    nameWords.join("").startsWith(queryStripped)
  );
}

// Exact (normalized) match first, then names that start with the typed
// text, then the rest — computed on the fully-stripped (no internal
// separators at all) form, so "lfo" vs "L.F.O." ranks as exact (both
// stripped to "lfo"), not merely "the rest".
export function rankOf(name: string, queryStripped: string): 0 | 1 | 2 {
  const stripped = extractWords(name).join("");
  if (stripped === queryStripped) return 0;
  if (stripped.startsWith(queryStripped)) return 1;
  return 2;
}

// In-memory reference implementation — never used by the production route,
// which must filter/order/limit in SQL instead of scanning/sorting an
// unbounded set in Node (tasks/lessons.md, the catalog-search bind-variable
// lesson). This exists so unit tests have a plain surface for the spec's
// examples, and so the scale-db verification script can compute an
// independent "expected" answer in JS to compare against
// searchIdsByWordStart's real, SQL-driven output over the same rows.
export function searchByWordStart<T extends { name: string }>(
  items: T[],
  rawQuery: string,
  limit: number,
): T[] {
  const queryWords = extractWords(rawQuery);
  if (queryWords.length === 0) {
    return [...items].sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit);
  }
  const queryStripped = queryWords.join("");
  return items
    .filter((item) => isWordStartMatch(item.name, queryWords, queryStripped))
    .sort((a, b) => {
      const diff = rankOf(a.name, queryStripped) - rankOf(b.name, queryStripped);
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    })
    .slice(0, limit);
}

// Production path. Returns [] without touching the database when the query
// has no letter/digit at all (callers must treat that as "blank query, show
// the unfiltered default list", same as no q — never as "zero results";
// see app/api/admin/artists/route.ts and .../labels/route.ts). Otherwise
// filters/orders/caps entirely in SQL: never materializes more than `limit`
// ids through Prisma, same shape as lib/catalog.ts's getCatalogPageBySearch.
//
// The two CTEs below ("folded", then "padded"/"stripped" derived from it)
// are deliberately plain, not MATERIALIZED: an earlier version forced
// materialization to compute the normalized name exactly once per row, but
// that forces a full scan of every row *before* any filtering, which also
// makes it impossible for the planner to ever use an index — measured
// against a 40k+-row scratch table, that cost every query (not just worst-
// case ones) ~300-500ms uniformly. A plain CTE lets the planner inline the
// expression into the WHERE/ORDER BY and match it against the GIN trigram
// expression indexes added by prisma/migrations/<word_start_search_trgm>
// (same accent-fold/separator-collapse expression, literal-for-literal):
// realistic queries (3+ letters) now run in 0-2ms; the pathological single-
// letter worst case ("a", matching roughly half the table) is unchanged —
// Postgres's planner falls back to a sequential scan for that one case on
// its own once ANALYZE has run, so "compute once per row" simply isn't
// worth its cost here, measured, not assumed.
//
// `table` is always one of our own two literal Prisma.sql fragments
// (Prisma.sql`"Artist"` / Prisma.sql`"Label"`), written by us, never
// derived from request input — nesting a Prisma.sql fragment inside
// another is the same pattern lib/catalog.ts's buildSearchClause uses.
export async function searchIdsByWordStart(
  table: Prisma.Sql,
  rawQuery: string,
  limit: number,
): Promise<string[]> {
  const queryWords = extractWords(rawQuery);
  if (queryWords.length === 0) return [];
  const queryStripped = queryWords.join("");

  // Each word is alnum-only coming out of extractWords, so this escaping is
  // currently a no-op — kept anyway, defensively, per the lesson that any
  // user-derived text embedded in a LIKE pattern gets escaped regardless of
  // what the current extraction path happens to guarantee.
  const wordConds = Prisma.join(
    queryWords.map(
      (w) => Prisma.sql`padded LIKE ${"% " + escapeLikeWildcards(w) + "%"}`,
    ),
    " AND ",
  );
  const strippedPrefixPattern = escapeLikeWildcards(queryStripped) + "%";

  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    WITH folded AS (
      SELECT id, name, translate(lower(name), ${ACCENT_FROM}, ${ACCENT_TO}) AS f
      FROM ${table}
    ), normalized AS (
      SELECT id, name,
        (' ' || trim(regexp_replace(f, '[^[:alnum:]]+', ' ', 'g')) || ' ') AS padded,
        regexp_replace(f, '[^[:alnum:]]+', '', 'g') AS stripped
      FROM folded
    )
    SELECT id FROM normalized
    WHERE (${wordConds}) OR stripped LIKE ${strippedPrefixPattern}
    ORDER BY
      CASE
        WHEN stripped = ${queryStripped} THEN 0
        WHEN stripped LIKE ${strippedPrefixPattern} THEN 1
        ELSE 2
      END,
      name ASC
    LIMIT ${limit}
  `);
  return rows.map((r) => r.id);
}
