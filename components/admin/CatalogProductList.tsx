import { Fragment } from "react";
import Link from "next/link";
import type { AdminLocale } from "@prisma/client";

import {
  catalogPageNumbers,
  joinGenreNames,
  splitContentsEntries,
  type CatalogResult,
} from "@/lib/catalog";
import { fullDate, relativeDate } from "@/lib/relative-date";
import { missingLabelFields } from "@/lib/dymo-label";
import { t } from "@/lib/i18n/t";

import { DeleteProductButton } from "@/app/admin/catalog/DeleteProductButton";
import { SellOneButton } from "@/app/admin/catalog/SellOneButton";
import { PlusOneButton } from "@/app/admin/catalog/PlusOneButton";

export function artistHref(artistId: string, from?: string): string {
  return from
    ? `/admin/catalog/artists/${artistId}?from=${encodeURIComponent(from)}`
    : `/admin/catalog/artists/${artistId}`;
}

// A product's artist line: a real linked artist is its own link, joined
// " / " for a product with several — the same place a plain joined
// string used to render. A Various Artists product instead links its
// own shared entity, then — only if `contents` is filled — shows each
// named contributor after it in parentheses, each a link when it
// matches an existing Artist (resolved once per page by
// resolveContentsArtistLinksForProducts, passed in as contentsLinks),
// plain text otherwise.
function ArtistCell({
  product,
  contentsLinks,
  from,
}: {
  product: {
    isVariousArtists: boolean;
    contents: string | null;
    productArtists: { position: number; artist: { id: string; name: string } }[];
  };
  contentsLinks: Map<string, { id: string; name: string }>;
  from?: string;
}) {
  const sorted = [...product.productArtists].sort((a, b) => a.position - b.position);

  if (!product.isVariousArtists) {
    return (
      <>
        {sorted.map((pa, i) => (
          <Fragment key={pa.artist.id}>
            {i > 0 && " / "}
            <Link href={artistHref(pa.artist.id, from)} className="hover:underline">
              {pa.artist.name}
            </Link>
          </Fragment>
        ))}
      </>
    );
  }

  const va = sorted[0];
  const entries = product.contents ? splitContentsEntries(product.contents) : [];
  return (
    <>
      {va && (
        <Link href={artistHref(va.artist.id, from)} className="hover:underline">
          {va.artist.name}
        </Link>
      )}
      {entries.length > 0 && (
        <span className="font-normal text-admin-ink-muted">
          {" ("}
          {entries.map((entry, i) => {
            const match = contentsLinks.get(entry);
            return (
              <Fragment key={`${entry}-${i}`}>
                {i > 0 && ", "}
                {match ? (
                  <Link href={artistHref(match.id, from)} className="hover:underline">
                    {entry}
                  </Link>
                ) : (
                  entry
                )}
              </Fragment>
            );
          })}
          {")"}
        </span>
      )}
    </>
  );
}

// The product table and pagination shared by /admin/catalog and an
// artist's own catalog page — one table, one place each row's markup
// lives, so the two pages can never drift apart.
export function CatalogProductList({
  result,
  locale,
  contentsLinks,
  emptyMessage,
  hrefForPage,
  from,
}: {
  result: CatalogResult;
  locale: AdminLocale;
  contentsLinks: Map<string, { id: string; name: string }>;
  emptyMessage: string;
  hrefForPage: (page: number) => string;
  from?: string;
}) {
  if (result.products.length === 0) {
    return (
      <p className="rounded border border-dashed border-admin-hairline p-8 text-center text-admin-ink-muted">
        {emptyMessage}
      </p>
    );
  }

  return (
    <>
      <ul className="divide-y divide-admin-hairline rounded border border-admin-hairline bg-admin-surface">
        {result.products.map((product) => (
          <li
            key={product.id}
            className="flex flex-col gap-2 p-3 md:flex-row md:items-center md:gap-4"
          >
            {/* Identity: artist — title, then label · genre, then dates */}
            <div className="min-w-0 flex-1 space-y-0.5 text-sm">
              <p className="truncate">
                <span className="font-semibold">
                  <ArtistCell product={product} contentsLinks={contentsLinks} from={from} />
                </span>
                <span className="text-admin-ink-muted"> — </span>
                <span>{product.title}</span>
              </p>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-admin-ink-muted">
                <span>{product.label.name}</span>
                <span aria-hidden>·</span>
                <span>{joinGenreNames(product.productGenres)}</span>
              </p>
              <p className="text-xs text-admin-ink-muted">
                <span title={fullDate(product.createdAt, locale)}>
                  {t("products.added", locale)} {relativeDate(product.createdAt, locale)}
                </span>
                <span aria-hidden> · </span>
                <span title={fullDate(product.updatedAt, locale)}>
                  {t("products.updated", locale)} {relativeDate(product.updatedAt, locale)}
                </span>
              </p>
            </div>

            {/* Stock, price and actions; wraps below the identity block on
                mobile. Quantity and price are fixed-width (their content
                is numeric and locale-independent) so their start x stays
                put; every action column sizes to max-content instead of
                a guessed px width, so it fits whichever language is
                active — since each column's text is the same string on
                every row, max-content still lines actions up row to row. */}
            <div className="grid grid-cols-[104px_76px_max-content_max-content_32px_max-content_max-content] items-center gap-x-4 gap-y-1 text-sm">
              <div className="text-right">
                <span
                  className={`font-semibold tabular-nums ${
                    product.quantity === 0 ? "text-red-400" : "text-admin-ink"
                  }`}
                >
                  {product.quantity}
                </span>
                <span className="text-xs text-admin-ink-muted">
                  {" "}
                  {t("products.inStockSuffix", locale)}
                </span>
              </div>
              <div className="text-right tabular-nums">
                €{Number(product.price).toFixed(2)}
              </div>
              <div className="flex justify-center">
                <SellOneButton id={product.id} quantity={product.quantity} locale={locale} />
              </div>
              <div className="flex justify-center">
                <PlusOneButton id={product.id} />
              </div>
              <div className="flex justify-center">
                {missingLabelFields(product).length === 0 && (
                  <a
                    href={`/api/admin/label/${product.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t("products.printLabel", locale)}
                    title={t("products.printLabel", locale)}
                    className="whitespace-nowrap text-admin-ink hover:underline"
                  >
                    🖨️
                  </a>
                )}
              </div>
              <div className="flex justify-center">
                <Link
                  href={`/admin/catalog/${product.id}/edit`}
                  className="whitespace-nowrap text-admin-ink hover:underline"
                >
                  {t("common.edit", locale)}
                </Link>
              </div>
              <div className="flex justify-center">
                <DeleteProductButton id={product.id} locale={locale} />
              </div>
            </div>
          </li>
        ))}
      </ul>

      {result.pageCount > 1 && (
        <nav className="flex items-center gap-1 text-sm" aria-label="Pagination">
          {result.page > 1 && (
            <Link
              href={hrefForPage(result.page - 1)}
              className="rounded border border-admin-hairline px-2 py-1 hover:bg-admin-raised"
            >
              {t("products.prev", locale)}
            </Link>
          )}
          {catalogPageNumbers(result.page, result.pageCount).map((n, i, arr) => (
            <Fragment key={n}>
              {i > 0 && n - arr[i - 1] > 1 && (
                <span className="px-1 text-admin-ink-muted">…</span>
              )}
              <Link
                href={hrefForPage(n)}
                aria-current={n === result.page ? "page" : undefined}
                className={`rounded px-2 py-1 ${
                  n === result.page
                    ? "bg-admin-ink text-admin-bg"
                    : "border border-admin-hairline hover:bg-admin-raised"
                }`}
              >
                {n}
              </Link>
            </Fragment>
          ))}
          {result.page < result.pageCount && (
            <Link
              href={hrefForPage(result.page + 1)}
              className="rounded border border-admin-hairline px-2 py-1 hover:bg-admin-raised"
            >
              {t("products.next", locale)}
            </Link>
          )}
        </nav>
      )}
    </>
  );
}
