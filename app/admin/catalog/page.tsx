import Link from "next/link";

import { getCatalogPage, resolveContentsArtistLinksForProducts } from "@/lib/catalog";
import { db } from "@/lib/db";
import { auth } from "@/lib/auth";
import { t, tCount, type TranslationKey } from "@/lib/i18n/t";
import { CatalogProductList } from "@/components/admin/CatalogProductList";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) =>
  (Array.isArray(v) ? v[0] : v) ?? undefined;

// Reached from a reference entity's "In use by N products" link
// (components/admin/ReferenceSection.tsx's productLinkParam) — one of these
// at a time narrows the list to that entity's products.
type FilterParam = "artistId" | "genreId" | "labelId" | "productTypeId";
const FILTER_ENTITIES: Record<
  FilterParam,
  { labelKey: TranslationKey; find: (id: string) => Promise<{ name: string } | null> }
> = {
  artistId: {
    labelKey: "products.filterArtist",
    find: (id) => db.artist.findUnique({ where: { id }, select: { name: true } }),
  },
  genreId: {
    labelKey: "products.filterGenre",
    find: (id) => db.genre.findUnique({ where: { id }, select: { name: true } }),
  },
  labelId: {
    labelKey: "products.filterLabel",
    find: (id) => db.label.findUnique({ where: { id }, select: { name: true } }),
  },
  productTypeId: {
    labelKey: "products.filterProductType",
    find: (id) =>
      db.productType.findUnique({ where: { id }, select: { name: true } }),
  },
};

type ActiveFilter = { param: FilterParam; id: string };

// "In stock only" defaults to ON — instock is only written into the
// querystring when explicitly turned off, keeping the (now-default) URL
// clean. `filter` carries the active entity filter through pagination/search
// links so it isn't lost by navigating; omit it to drop the filter (the
// "Clear" link on the filter banner does this).
function adminHref(
  q: string | undefined,
  page: number,
  instock: boolean,
  filter?: ActiveFilter,
): string {
  const sp = new URLSearchParams();
  if (q) sp.set("q", q);
  if (page > 1) sp.set("page", String(page));
  if (!instock) sp.set("instock", "false");
  if (filter) sp.set(filter.param, filter.id);
  const qs = sp.toString();
  return qs ? `/admin/catalog?${qs}` : "/admin/catalog";
}

export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const session = await auth();
  const locale = session!.user.locale;
  const sp = await searchParams;
  const q = one(sp.q);
  const instock = one(sp.instock) !== "false";

  // At most one entity filter is honored at a time — if more than one param
  // is present (not reachable via this app's own links), the first match in
  // this fixed order wins.
  const activeFilter: ActiveFilter | undefined = (
    ["artistId", "genreId", "labelId", "productTypeId"] as FilterParam[]
  )
    .map((param) => ({ param, id: one(sp[param]) }))
    .find((f): f is ActiveFilter => !!f.id);

  const [result, filterEntity] = await Promise.all([
    getCatalogPage({
      q,
      onlyInStock: instock,
      sort: "date",
      page: one(sp.page),
      artistIds: activeFilter?.param === "artistId" ? [activeFilter.id] : undefined,
      genreId: activeFilter?.param === "genreId" ? activeFilter.id : undefined,
      labelId: activeFilter?.param === "labelId" ? activeFilter.id : undefined,
      productTypeId:
        activeFilter?.param === "productTypeId" ? activeFilter.id : undefined,
    }),
    activeFilter
      ? FILTER_ENTITIES[activeFilter.param].find(activeFilter.id)
      : Promise.resolve(null),
  ]);
  const contentsLinks = await resolveContentsArtistLinksForProducts(result.products);
  const catalogUrl = adminHref(q, result.page, instock, activeFilter);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("products.title", locale)}</h1>
          <p className="text-sm text-admin-ink-muted">
            {result.total}{" "}
            {tCount(result.total, "products.countSingular", "products.countPlural", locale)}
          </p>
        </div>
        <Link
          href="/admin/catalog/new"
          className="rounded bg-admin-ink transition-colors duration-150 ease-out hover:bg-signal px-3 py-2 text-sm font-medium text-admin-bg"
        >
          {t("products.addButton", locale)}
        </Link>
      </div>

      <form method="get" action="/admin/catalog" className="flex gap-2">
        <input
          type="search"
          name="q"
          defaultValue={q ?? ""}
          placeholder={t("products.searchPlaceholder", locale)}
          className="w-full max-w-sm rounded border border-admin-hairline px-3 py-2 text-sm"
        />
        <button
          type="submit"
          className="rounded border border-admin-hairline px-3 py-2 text-sm"
        >
          {t("products.searchButton", locale)}
        </button>
        {q && (
          <Link
            href={adminHref(undefined, 1, instock, activeFilter)}
            className="rounded px-3 py-2 text-sm text-admin-ink-muted underline"
          >
            {t("products.clear", locale)}
          </Link>
        )}
        <Link
          href={adminHref(q, 1, !instock, activeFilter)}
          aria-pressed={instock}
          className={`rounded border px-3 py-2 text-sm ${
            instock
              ? "border-signal bg-signal/10 text-signal"
              : "border-admin-hairline text-admin-ink-muted"
          }`}
        >
          {t("products.inStockOnly", locale)}
        </Link>
      </form>

      {activeFilter && (
        <p className="text-sm text-admin-ink-muted">
          {t("products.filteredByPrefix", locale)}{" "}
          {t(FILTER_ENTITIES[activeFilter.param].labelKey, locale)}
          {filterEntity ? `: ${filterEntity.name}` : ""}
          <span aria-hidden> · </span>
          <Link href={adminHref(q, 1, instock)} className="underline">
            {t("products.clearFilter", locale)}
          </Link>
        </p>
      )}

      <CatalogProductList
        result={result}
        locale={locale}
        contentsLinks={contentsLinks}
        emptyMessage={
          q
            ? t("products.emptySearch", locale)
            : activeFilter
              ? t("products.emptyFilter", locale)
              : t("products.emptyDefault", locale)
        }
        hrefForPage={(n) => adminHref(q, n, instock, activeFilter)}
        from={catalogUrl}
      />
    </div>
  );
}
