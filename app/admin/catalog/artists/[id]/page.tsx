import Link from "next/link";
import { notFound } from "next/navigation";

import { getArtistCatalogPage, resolveContentsArtistLinksForProducts } from "@/lib/catalog";
import { db } from "@/lib/db";
import { auth } from "@/lib/auth";
import { t, tCount } from "@/lib/i18n/t";
import { CatalogProductList } from "@/components/admin/CatalogProductList";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) =>
  (Array.isArray(v) ? v[0] : v) ?? undefined;

// "In stock only" defaults to ON, same convention as /admin/catalog —
// instock is only written into the querystring when explicitly turned
// off. `from`, when present, is the catalog URL this page was reached
// from (set by CatalogProductList's artist links) and is preserved
// across the toggle and pagination so the back link always returns to
// exactly where the admin started browsing.
function artistCatalogHref(
  artistId: string,
  page: number,
  instock: boolean,
  from: string | undefined,
): string {
  const sp = new URLSearchParams();
  if (page > 1) sp.set("page", String(page));
  if (!instock) sp.set("instock", "false");
  if (from) sp.set("from", from);
  const qs = sp.toString();
  return qs ? `/admin/catalog/artists/${artistId}?${qs}` : `/admin/catalog/artists/${artistId}`;
}

export default async function ArtistCatalogPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const session = await auth();
  const locale = session!.user.locale;
  const { id } = await params;
  const sp = await searchParams;
  const instock = one(sp.instock) !== "false";
  const from = one(sp.from);

  const artist = await db.artist.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!artist) notFound();

  const result = await getArtistCatalogPage(artist.id, artist.name, {
    onlyInStock: instock,
    page: one(sp.page),
  });
  const contentsLinks = await resolveContentsArtistLinksForProducts(result.products);

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={from ?? "/admin/catalog"}
          className="text-sm text-admin-ink-muted underline"
        >
          {t("products.backToCatalog", locale)}
        </Link>
      </div>

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{artist.name}</h1>
          <p className="text-sm text-admin-ink-muted">
            {result.total}{" "}
            {tCount(result.total, "products.countSingular", "products.countPlural", locale)}
          </p>
        </div>
        <Link
          href={artistCatalogHref(artist.id, 1, !instock, from)}
          aria-pressed={instock}
          className={`rounded border px-3 py-2 text-sm ${
            instock
              ? "border-signal bg-signal/10 text-signal"
              : "border-admin-hairline text-admin-ink-muted"
          }`}
        >
          {t("products.inStockOnly", locale)}
        </Link>
      </div>

      <CatalogProductList
        result={result}
        locale={locale}
        contentsLinks={contentsLinks}
        emptyMessage={t("products.emptyArtist", locale)}
        hrefForPage={(n) => artistCatalogHref(artist.id, n, instock, from)}
        from={artistCatalogHref(artist.id, result.page, instock, from)}
      />
    </div>
  );
}
