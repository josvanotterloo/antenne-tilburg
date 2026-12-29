import { Prisma, type AdminLocale } from "@prisma/client";

import { db } from "@/lib/db";
import { logEvent } from "@/lib/log/log";

// Shared catalog query logic for the public /stock listing and /admin/catalog.
// Keep all filtering/sorting/pagination server-side — the catalog may reach
// tens of thousands of rows.

export const JUST_IN_DAYS = 30;
export const PAGE_SIZE = 50;

export type CatalogSort = "date" | "artist" | "label" | "type" | "title";
export type SortOrder = "asc" | "desc";

// artistIds/labelId/productTypeId/justIn below, and the "artist"/"label" sort
// orders in buildCatalogOrderBy, are general-purpose filtering capability for
// admin/API consumers — no production caller currently exercises all of them
// (admin's catalog page only uses q/onlyInStock/sort:date/page as of the New
// Arrivals overhaul), but they remain part of this module's public contract;
// verify real callers before deleting rather than assuming dead code.
export interface CatalogFilters {
  /** Matches if ANY linked artist is in this set — powers the clickable
   * artist chips (multiple chips active = OR). */
  artistIds?: string[] | null;
  genreId?: string | null;
  labelId?: string | null;
  productTypeId?: string | null;
  condition?: "NEW" | "SECONDHAND" | null;
  justIn?: boolean;
  onlyInStock?: boolean;
  /** FTS-matched ids, injected when `q` is present. */
  ids?: string[] | null;
  /** Injectable for deterministic tests. */
  now?: Date;
}

export function buildCatalogWhere(f: CatalogFilters): Prisma.ProductWhereInput {
  const where: Prisma.ProductWhereInput = {};
  if (f.onlyInStock) where.inStock = true;
  if (f.condition) where.condition = f.condition;
  if (f.artistIds?.length) {
    where.productArtists = { some: { artistId: { in: f.artistIds } } };
  }
  if (f.genreId) where.productGenres = { some: { genreId: f.genreId } };
  if (f.labelId) where.labelId = f.labelId;
  if (f.productTypeId) where.productTypeId = f.productTypeId;
  if (f.justIn) {
    const now = f.now ?? new Date();
    where.createdAt = {
      gte: new Date(now.getTime() - JUST_IN_DAYS * 86_400_000),
    };
  }
  if (f.ids) where.id = { in: f.ids };
  return where;
}

// Ordered display name for a product's artist(s), joined "Artist1 / Artist2"
// — shared by every rendering surface (listing rows, detail page, RSS,
// structured data, newsletter).
export function joinArtistNames(
  productArtists: { position: number; artist: { name: string } }[],
): string {
  return [...productArtists]
    .sort((a, b) => a.position - b.position)
    .map((pa) => pa.artist.name)
    .join(" / ");
}

// Ordered display string for a product's genre(s), joined "Genre1 · Genre2"
// — shared by every rendering surface (admin list, public pages, RSS,
// structured data, print label falls back to just the first).
export function joinGenreNames(
  productGenres: { position: number; genre: { name: string } }[],
): string {
  return [...productGenres]
    .sort((a, b) => a.position - b.position)
    .map((pg) => pg.genre.name)
    .join(" · ");
}

// The product's own description, or a composed fallback — shared by the public
// detail page's <meta name="description"> and its Product JSON-LD.
export function composeProductDescription(p: {
  productArtists: { position: number; artist: { name: string } }[];
  title: string;
  description: string | null;
  productType: { name: string };
  label: { name: string };
}): string {
  return (
    p.description ??
    `${joinArtistNames(p.productArtists)} — ${p.title} (${p.productType.name}) on ${p.label.name}.`
  );
}

export function buildCatalogOrderBy(
  sort?: string,
  order?: string,
):
  | Prisma.ProductOrderByWithRelationInput
  | Prisma.ProductOrderByWithRelationInput[] {
  const explicit: SortOrder | undefined =
    order === "asc" ? "asc" : order === "desc" ? "desc" : undefined;
  switch (sort) {
    case "artist":
      return [{ primaryArtistName: explicit ?? "asc" }, { title: "asc" }];
    case "label":
      return { label: { name: explicit ?? "asc" } };
    case "type":
      return { productType: { name: explicit ?? "asc" } };
    case "title":
      return { title: explicit ?? "asc" };
    case "date":
    default:
      return { createdAt: explicit ?? "desc" };
  }
}

export function parsePage(page?: string | number): number {
  const n = typeof page === "number" ? page : Number.parseInt(page ?? "", 10);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

export function pageToSkip(page?: string | number): number {
  return (parsePage(page) - 1) * PAGE_SIZE;
}

export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

// Bounded set of page numbers to render: always first + last + the current
// page and its neighbours. Keeps pagination small even at hundreds of pages;
// the renderer inserts an ellipsis wherever the numbers are non-consecutive.
export function catalogPageNumbers(page: number, pageCount: number): number[] {
  const set = new Set<number>();
  for (const n of [1, page - 1, page, page + 1, pageCount]) {
    if (n >= 1 && n <= pageCount) set.add(n);
  }
  return [...set].sort((a, b) => a - b);
}

// A product is "Just In" if created within the last JUST_IN_DAYS. `now` is
// injectable for tests (and keeps time-reading out of component render bodies).
export function isJustIn(
  createdAt: Date | string,
  now: number = Date.now(),
): boolean {
  return now - new Date(createdAt).getTime() < JUST_IN_DAYS * 86_400_000;
}

// Catalog search: the generated `search_vector` (full-word FTS over title +
// description + contents) OR'd with pg_trgm trigram matching on title and
// contents — ILIKE for substrings/partials ("bio" and "sphere" both match
// "Biosphere") and the `%` similarity operator for fuzzy/typo matches — OR'd
// with EXISTS subqueries matching any linked artist's name, the product's
// label name, and any linked genre's name the same way (a GENERATED column
// can't reference a joined table, so none of artist/label/genre matching
// can live in search_vector itself). `contents` needs no EXISTS/join — it's
// a column on Product itself — so a name typed into a Various Artists
// product's contents (e.g. "Surgeon") matches the same way a real linked
// artist would. Catalog number is matched with a plain case-insensitive
// ILIKE, not the `%` similarity operator — a typo-tolerant fuzzy match
// makes no sense for a precise code the way it does for a name — and both
// the stored value and the typed term have spaces/hyphens/dots stripped via
// `translate()` first, so "ZR-001", "ZR 001" and "ZR001" all match each
// other regardless of which form is stored or typed. That `translate(...)`
// wrapper means this clause can't use the catalogNumber index were one ever
// added; at the current catalog size this full scan is fine, but if it ever
// shows up slow, a functional trigram index on the stripped expression
// would fix it — not attempted here, since nothing today indicates it's
// needed. Trigram GIN indexes (migrations `catalog_fuzzy_search`,
// `finalize_artist_entity`, `label_search_trgm`,
// `add_various_artists_support`, and `product_genre_many_to_many`) keep the
// rest fast. Returns a boolean Prisma.sql fragment (no leading WHERE) —
// shared by searchProductIds below and getCatalogPageBySearch, which needs
// the identical predicate inside its own count/id-page raw queries rather
// than a second, hand-duplicated copy of it.
function buildSearchClause(term: string): Prisma.Sql {
  // Escape LIKE wildcards so a user-typed % or _ is matched literally.
  const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const strippedTerm = term.replace(/[-.\s]/g, "");
  // A query of only separators (e.g. "-", ".", "---") strips to "" — an
  // empty ILIKE pattern ('%%') matches every row with a non-null
  // catalogNumber, which is nearly the whole catalog. Omit the clause
  // entirely rather than let that degenerate case through.
  const catalogNumberClause = strippedTerm
    ? Prisma.sql`OR translate(p."catalogNumber", ' -.', '') ILIKE ${`%${strippedTerm.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}`
    : Prisma.empty;
  return Prisma.sql`(
    p.search_vector @@ websearch_to_tsquery('english', ${term})
    OR p.title ILIKE ${like}
    OR p.title % ${term}
    OR p.contents ILIKE ${like}
    OR p.contents % ${term}
    ${catalogNumberClause}
    OR EXISTS (
      SELECT 1 FROM "ProductArtist" pa
      JOIN "Artist" a ON a.id = pa."artistId"
      WHERE pa."productId" = p.id
        AND (a.name ILIKE ${like} OR a.name % ${term})
    )
    OR EXISTS (
      SELECT 1 FROM "Label" l
      WHERE l.id = p."labelId"
        AND (l.name ILIKE ${like} OR l.name % ${term})
    )
    OR EXISTS (
      SELECT 1 FROM "ProductGenre" pg
      JOIN "Genre" g ON g.id = pg."genreId"
      WHERE pg."productId" = p.id
        AND (g.name ILIKE ${like} OR g.name % ${term})
    )
  )`;
}

// Safety net, not a correctness guarantee: searchProductIds's result is
// materialized into Prisma's `id: { in: ids } }` by getCatalogPage's
// fallback path (buildCatalogWhere, below) for any q combined with a filter
// other than plain onlyInStock — and Postgres rejects a prepared statement
// with more than 32,767 bind variables, one per id. No production caller
// combines q with those other filters today (see CatalogFilters' comment),
// so this LIMIT exists only to stop a future or malicious combination from
// crashing the page — it does not paginate or count correctly once hit
// (the ids beyond the cap are silently dropped, in arbitrary order, since
// there's no ORDER BY here). The real fix for the one combination that IS
// used in production (q + onlyInStock) is getCatalogPageBySearch below,
// which never materializes an id array at all.
export const SEARCH_IDS_CAP = 10_000;

export async function searchProductIds(q: string): Promise<string[]> {
  const term = q.trim();
  // A query with no non-separator character (e.g. "-", ".", "---") carries
  // no real signal for any clause, not just the catalog-number one —
  // treat it exactly like an empty query.
  if (!term || !term.replace(/[-.\s]/g, "")) return [];
  const rows = await db.$queryRaw<{ id: string }[]>(
    Prisma.sql`
      SELECT id FROM "Product" p
      WHERE ${buildSearchClause(term)}
      LIMIT ${SEARCH_IDS_CAP}
    `,
  );
  if (rows.length >= SEARCH_IDS_CAP) {
    // No request-id threading here: lib/catalog.ts is imported from server
    // components and scripts with no request context (lib/log/context.ts's
    // AsyncLocalStorage is Node-only and not safe to import into this
    // module — it broke the build for a page that bundles this
    // transitively), so there's never a real one to report anyway.
    logEvent({ event: "catalog.search.capped", requestId: "unknown", cap: SEARCH_IDS_CAP });
  }
  return rows.map((r) => r.id);
}

export const CATALOG_INCLUDE = {
  label: true,
  productType: true,
  productArtists: {
    include: { artist: true },
    orderBy: { position: "asc" },
  },
  productGenres: {
    include: { genre: true },
    orderBy: { position: "asc" },
  },
} as const;

export type CatalogProduct = Prisma.ProductGetPayload<{
  include: typeof CATALOG_INCLUDE;
}>;

export interface CatalogQuery {
  q?: string;
  artistIds?: string[] | null;
  genreId?: string | null;
  labelId?: string | null;
  productTypeId?: string | null;
  condition?: "NEW" | "SECONDHAND" | null;
  justIn?: boolean;
  onlyInStock?: boolean;
  sort?: string;
  order?: string;
  page?: string | number;
}

export interface CatalogResult {
  products: CatalogProduct[];
  total: number;
  page: number;
  pageCount: number;
}

// The only production combination of a search term with another filter
// (admin's catalog page: q + onlyInStock, always sort:"date" — see
// CatalogFilters' comment on the other filters being unexercised with q).
// Counts and paginates with the search predicate entirely in SQL, so the
// bind-variable crash that getCatalogPage's general path is merely capped
// against (see SEARCH_IDS_CAP) cannot happen here at all: at most PAGE_SIZE
// ids are ever materialized, regardless of how many rows match.
async function getCatalogPageBySearch(
  term: string,
  onlyInStock: boolean | undefined,
  page: string | number | undefined,
  order: string | undefined,
): Promise<CatalogResult> {
  const clause = buildSearchClause(term);
  const stockClause = onlyInStock ? Prisma.sql`AND p."inStock" = true` : Prisma.empty;
  const dir = order === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const skip = pageToSkip(page);

  const [{ total }] = await db.$queryRaw<{ total: number }[]>(
    Prisma.sql`SELECT count(*)::int AS total FROM "Product" p WHERE ${clause} ${stockClause}`,
  );

  const idRows = await db.$queryRaw<{ id: string }[]>(
    Prisma.sql`
      SELECT p.id FROM "Product" p
      WHERE ${clause} ${stockClause}
      ORDER BY p."createdAt" ${dir}
      LIMIT ${PAGE_SIZE} OFFSET ${skip}
    `,
  );
  const pageIds = idRows.map((r) => r.id);

  // Bounded to at most PAGE_SIZE ids — safe to hand to Prisma's typed
  // findMany for the actual row shape (CATALOG_INCLUDE). Its own orderBy
  // reproduces the same ordering among just these ids.
  const products = pageIds.length
    ? await db.product.findMany({
        where: { id: { in: pageIds } },
        orderBy: { createdAt: order === "asc" ? "asc" : "desc" },
        include: CATALOG_INCLUDE,
      })
    : [];

  return {
    products,
    total,
    page: parsePage(page),
    pageCount: pageCount(total),
  };
}

// Orchestrates a full catalog page: optional FTS, filtered/sorted query and the
// matching count run in parallel, server-side, always bounded by take/skip.
// Shared by /stock (onlyInStock) and /admin/catalog.
export async function getCatalogPage(
  query: CatalogQuery,
): Promise<CatalogResult> {
  const trimmed = query.q?.trim();
  // A term with no non-separator character carries no real signal for any
  // clause — treat it exactly like no term at all (same as searchProductIds).
  const term = trimmed && trimmed.replace(/[-.\s]/g, "") ? trimmed : undefined;

  // Route to the SQL-first path whenever it's safe to: a search term with
  // no other structural filter and no non-default sort. Every other
  // combination (no term, or q mixed with a filter/sort no production
  // caller actually uses — see CatalogFilters) falls through to the
  // general path below, protected only by searchProductIds's cap.
  if (
    term &&
    !query.artistIds?.length &&
    !query.genreId &&
    !query.labelId &&
    !query.productTypeId &&
    !query.condition &&
    !query.justIn &&
    (!query.sort || query.sort === "date")
  ) {
    return getCatalogPageBySearch(term, query.onlyInStock, query.page, query.order);
  }

  const ids = term ? await searchProductIds(term) : undefined;

  const where = buildCatalogWhere({
    artistIds: query.artistIds,
    genreId: query.genreId,
    labelId: query.labelId,
    productTypeId: query.productTypeId,
    condition: query.condition,
    justIn: query.justIn,
    onlyInStock: query.onlyInStock,
    ids,
  });
  const orderBy = buildCatalogOrderBy(query.sort, query.order);

  const [products, total] = await Promise.all([
    db.product.findMany({
      where,
      orderBy,
      skip: pageToSkip(query.page),
      take: PAGE_SIZE,
      include: CATALOG_INCLUDE,
    }),
    db.product.count({ where }),
  ]);

  return {
    products,
    total,
    page: parsePage(query.page),
    pageCount: pageCount(total),
  };
}

// Normalizes a name for comparison: lowercase, with at most one trailing
// period stripped. Shared, as a single Prisma.sql fragment, by both
// getArtistCatalogPage's match predicate and resolveContentsArtistLinks'
// lookup below — they must treat a trailing period identically (an
// admin's list-ending punctuation on `contents`, or a name that
// genuinely ends in one, e.g. "V.U.L.V.A.") or a product could match the
// artist-page query but fail to render as a link on the catalog list, or
// the reverse.
function normalizedNameSql(expr: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`lower(regexp_replace(${expr}, '\\.$', ''))`;
}

// A Various-Artists product's `contents` field is the only place a
// compilation's real contributors are recorded (see
// docs/features/various-artists-compilations.md) — split on commas,
// each trimmed entry compared via normalizedNameSql against the given
// artist's name. Exact equality after splitting, never ILIKE, so a name
// containing %, _ or other pattern-special characters can never act as a
// wildcard. A collaboration entry ("DJ OPTIV & RYME TYME") is never
// split further: it matches only an artist whose name is that exact
// entry.
function contentsMatchesArtistSql(artistName: string): Prisma.Sql {
  return Prisma.sql`(
    p."isVariousArtists" = true
    AND EXISTS (
      SELECT 1 FROM unnest(string_to_array(p.contents, ',')) AS raw_entry
      WHERE ${normalizedNameSql(Prisma.sql`trim(raw_entry)`)} = ${normalizedNameSql(Prisma.sql`${artistName}`)}
    )
  )`;
}

export interface ArtistCatalogQuery {
  onlyInStock?: boolean;
  order?: string;
  page?: string | number;
}

// One artist's admin catalog page: products linked via the real
// ProductArtist join table, OR'd with Various-Artists products whose
// free-text `contents` names this artist as a contributor (see
// contentsMatchesArtistSql) — no schema change, no backfill, no form
// change. A single OR'd EXISTS rather than a UNION of two queries: both
// shapes measured well under 100ms at 8,200 seeded Various-Artists rows
// (scripts/verify-artist-page-scale.ts), and this one composes more
// simply with the existing count/pagination/in-stock pattern, mirroring
// getCatalogPageBySearch above. Revisit only if real usage shows it's
// actually slow.
export async function getArtistCatalogPage(
  artistId: string,
  artistName: string,
  query: ArtistCatalogQuery,
): Promise<CatalogResult> {
  const matchClause = Prisma.sql`(
    EXISTS (SELECT 1 FROM "ProductArtist" pa WHERE pa."productId" = p.id AND pa."artistId" = ${artistId})
    OR ${contentsMatchesArtistSql(artistName)}
  )`;
  const stockClause = query.onlyInStock ? Prisma.sql`AND p."inStock" = true` : Prisma.empty;
  const dir = query.order === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const skip = pageToSkip(query.page);

  const [{ total }] = await db.$queryRaw<{ total: number }[]>(
    Prisma.sql`SELECT count(*)::int AS total FROM "Product" p WHERE ${matchClause} ${stockClause}`,
  );

  const idRows = await db.$queryRaw<{ id: string }[]>(
    Prisma.sql`
      SELECT p.id FROM "Product" p
      WHERE ${matchClause} ${stockClause}
      ORDER BY p."createdAt" ${dir}
      LIMIT ${PAGE_SIZE} OFFSET ${skip}
    `,
  );
  const pageIds = idRows.map((r) => r.id);

  const products = pageIds.length
    ? await db.product.findMany({
        where: { id: { in: pageIds } },
        orderBy: { createdAt: query.order === "asc" ? "asc" : "desc" },
        include: CATALOG_INCLUDE,
      })
    : [];

  return { products, total, page: parsePage(query.page), pageCount: pageCount(total) };
}

// Splits a Various-Artists product's `contents` field into individual
// contributor entries: comma-separated, trimmed, blanks dropped. Used by
// resolveContentsArtistLinksForProducts and by the catalog-list renderer
// to know which entries to show per product.
export function splitContentsEntries(contents: string): string[] {
  return contents
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

// Resolves a page's worth of `contents` entries to existing Artist rows,
// using the exact same normalization (normalizedNameSql) as
// getArtistCatalogPage's match predicate — not a plain `name in [...]` on
// the raw strings, which would miss "TERO." against an Artist named
// "TERO", or an artist whose own name carries internal periods. Bounded
// to the distinct entries actually passed in — never a query over the
// whole catalog.
export async function resolveContentsArtistLinks(
  entries: string[],
): Promise<Map<string, { id: string; name: string }>> {
  if (entries.length === 0) return new Map();
  // DISTINCT ON + a deterministic tiebreaker (lowest id): Artist.name is
  // only unique case-sensitively, so two rows could in principle
  // normalize to the same entry (e.g. differing only by case or a
  // trailing period) — without this, which one an entry resolves to
  // would depend on arbitrary row order rather than being deterministic.
  const rows = await db.$queryRaw<{ entry: string; id: string; name: string }[]>(Prisma.sql`
    SELECT DISTINCT ON (e.entry) e.entry, a.id, a.name
    FROM unnest(${entries}::text[]) AS e(entry)
    JOIN "Artist" a ON ${normalizedNameSql(Prisma.sql`a.name`)} = ${normalizedNameSql(Prisma.sql`e.entry`)}
    ORDER BY e.entry, a.id
  `);
  return new Map(rows.map((r) => [r.entry, { id: r.id, name: r.name }]));
}

// Convenience wrapper: collects the distinct contents entries across just
// the given (already page-bounded) products' Various-Artists rows, then
// resolves them in one call — rendering a page of up to PAGE_SIZE rows
// never needs more than one extra query, regardless of catalog size.
export async function resolveContentsArtistLinksForProducts(
  products: { isVariousArtists: boolean; contents: string | null }[],
): Promise<Map<string, { id: string; name: string }>> {
  const entries = new Set<string>();
  for (const p of products) {
    if (!p.isVariousArtists || !p.contents) continue;
    for (const entry of splitContentsEntries(p.contents)) entries.add(entry);
  }
  return resolveContentsArtistLinks([...entries]);
}

// The N most recent arrivals — in-stock only when onlyInStock is set,
// newest-first by default or sorted by sort/order when given (see
// buildCatalogOrderBy). Powers the home "Just In" section, the RSS feed,
// and public /stock (100 latest, no pagination).
export function getLatestProducts(
  limit = 100,
  onlyInStock = false,
  sort?: string,
  order?: string,
): Promise<CatalogProduct[]> {
  return db.product.findMany({
    where: buildCatalogWhere({ onlyInStock }),
    orderBy: buildCatalogOrderBy(sort, order),
    take: limit,
    include: CATALOG_INCLUDE,
  });
}

// The shop week runs Monday 00:00 – Sunday 24:00 in the shop's timezone, so
// week boundaries land where a Tilburg crate-digger expects them regardless
// of the server's clock.
export const SHOP_TZ = "Europe/Amsterdam";

// On create, createdAt (DB clock) and updatedAt (Prisma client clock) differ
// by milliseconds; a real restock is minutes-to-days later. One minute cleanly
// separates "never touched since creation" from "updated later".
const RESTOCK_EPSILON_MS = 60_000;

const SHOP_CLOCK = new Intl.DateTimeFormat("en-US", {
  timeZone: SHOP_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

// Wall-clock parts of an instant, read in the shop timezone.
function shopClock(at: Date) {
  const p = Object.fromEntries(
    SHOP_CLOCK.formatToParts(at).map((x) => [x.type, x.value]),
  );
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour) % 24, // "24" at midnight in some ICU versions
    minute: Number(p.minute),
    second: Number(p.second),
  };
}

// UTC instant of shop-local midnight on a calendar date: guess UTC midnight,
// then subtract the zone offset measured at the guess. Two passes absorb a
// DST change between guess and result (CET/CEST shift by one hour, at 02:00,
// so this always converges).
function shopMidnightUTC(year: number, month: number, day: number): Date {
  const target = Date.UTC(year, month - 1, day);
  let utc = target;
  for (let i = 0; i < 2; i++) {
    const c = shopClock(new Date(utc));
    const seen = Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, c.second);
    utc -= seen - target;
  }
  return new Date(utc);
}

// [start, end) of the shop week containing `now`, shifted by whole weeks
// (0 = this week, -1 = last week). Monday 00:00 shop time is inclusive.
export function weekRange(
  offsetWeeks = 0,
  now: Date = new Date(),
): { start: Date; end: Date } {
  const c = shopClock(now);
  // Calendar-date arithmetic in UTC ms — no DST inside date-only math.
  const dateOnly = Date.UTC(c.year, c.month - 1, c.day);
  const mondayIdx = (new Date(dateOnly).getUTCDay() + 6) % 7; // Mon=0 … Sun=6
  const monday = new Date(
    dateOnly - mondayIdx * 86_400_000 + offsetWeeks * 7 * 86_400_000,
  );
  const nextMonday = new Date(monday.getTime() + 7 * 86_400_000);
  const toMidnight = (d: Date) =>
    shopMidnightUTC(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  return { start: toMidnight(monday), end: toMidnight(nextMonday) };
}

// Inclusive shop-local calendar-date range [from 00:00, day-after-to 00:00),
// as UTC instants. Returns null on malformed dates or a reversed range.
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function shopDayRange(
  from: string,
  to: string,
): { start: Date; end: Date } | null {
  const f = ISO_DATE.exec(from);
  const t = ISO_DATE.exec(to);
  if (!f || !t) return null;
  const start = shopMidnightUTC(Number(f[1]), Number(f[2]), Number(f[3]));
  const dayAfterTo = new Date(
    Date.UTC(Number(t[1]), Number(t[2]) - 1, Number(t[3])) + 86_400_000,
  );
  const end = shopMidnightUTC(
    dayAfterTo.getUTCFullYear(),
    dayAfterTo.getUTCMonth() + 1,
    dayAfterTo.getUTCDate(),
  );
  if (start.getTime() >= end.getTime()) return null;
  return { start, end };
}

// An instant's calendar date in the shop timezone, as yyyy-mm-dd (en-CA
// locale formats exactly that). Used for date-input defaults.
const SHOP_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: SHOP_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function shopDateISO(date: Date): string {
  return SHOP_DATE.format(date);
}

// Human-readable date/time, pinned to SHOP_TZ — for use in server components,
// where the bare Date#toLocaleDateString()/toLocaleTimeString() would format
// using the server's own OS timezone/locale instead of the shop's. The
// locale tag follows the admin's preference; the timezone never changes —
// timezone and locale are orthogonal.
const SHOP_DISPLAY_DATE: Record<AdminLocale, Intl.DateTimeFormat> = {
  EN: new Intl.DateTimeFormat("en-US", {
    timeZone: SHOP_TZ,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }),
  NL: new Intl.DateTimeFormat("nl-NL", {
    timeZone: SHOP_TZ,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }),
};
const SHOP_DISPLAY_TIME: Record<AdminLocale, Intl.DateTimeFormat> = {
  EN: new Intl.DateTimeFormat("en-US", {
    timeZone: SHOP_TZ,
    hour: "numeric",
    minute: "2-digit",
  }),
  NL: new Intl.DateTimeFormat("nl-NL", {
    timeZone: SHOP_TZ,
    hour: "numeric",
    minute: "2-digit",
  }),
};

export function shopDisplayDate(date: Date, locale: AdminLocale): string {
  return SHOP_DISPLAY_DATE[locale].format(date);
}

export function shopDisplayTime(date: Date, locale: AdminLocale): string {
  return SHOP_DISPLAY_TIME[locale].format(date);
}

// [start, end) of the given shop-local calendar month, as UTC instants.
// Returns null on malformed input (untrusted — comes from a URL query param).
const ISO_MONTH = /^(\d{4})-(\d{2})$/;

export function shopMonthRange(
  month: string,
): { start: Date; end: Date } | null {
  const m = ISO_MONTH.exec(month);
  if (!m) return null;
  const year = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  const start = shopMidnightUTC(year, mo, 1);
  const next = mo === 12 ? { y: year + 1, m: 1 } : { y: year, m: mo + 1 };
  const end = shopMidnightUTC(next.y, next.m, 1);
  return { start, end };
}

// An instant's shop-local calendar month, as YYYY-MM.
export function shopMonthISO(date: Date): string {
  return shopDateISO(date).slice(0, 7);
}

// month +/- delta whole months, wrapping across year boundaries. Assumes an
// already-valid "YYYY-MM" (page nav only — the untrusted-input path is
// shopMonthRange above).
export function shiftMonth(month: string, delta: number): string {
  const [year, mo] = month.split("-").map(Number);
  const total = year * 12 + (mo - 1) + delta;
  const newYear = Math.floor(total / 12);
  const newMonth = (total % 12) + 1;
  return `${newYear}-${String(newMonth).padStart(2, "0")}`;
}

// A restock: touched meaningfully after creation (see RESTOCK_EPSILON_MS)
// with stock remaining. Shared by Back In Stock and the newsletter arrivals.
export function isRestock(p: {
  createdAt: Date | string;
  updatedAt: Date | string;
  quantity: number;
}): boolean {
  return (
    p.quantity > 0 &&
    new Date(p.updatedAt).getTime() - new Date(p.createdAt).getTime() >
      RESTOCK_EPSILON_MS
  );
}
