import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";

import { getLatestProducts } from "@/lib/catalog";
import { COLUMNS, ProductRow } from "@/components/stock/ProductRow";
import { getPublishedPosts, postDateLabel } from "@/lib/blog";
import { getOpeningHours, toOpeningHoursSpecification } from "@/lib/opening-hours";
import { localBusinessJsonLd } from "@/lib/structured-data";
import { serializeJsonLd } from "@/lib/json-ld";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  description:
    "Antenne Recordshop — electronic-music vinyl and tape in Tilburg, inside Sam-Sam vintage. New releases, a deep second-hand section, independent Discogs stock, and the latest arrivals.",
};

export default async function HomePage() {
  const [products, allPosts, hours] = await Promise.all([
    getLatestProducts(5, true),
    getPublishedPosts(),
    getOpeningHours(),
  ]);
  const posts = allPosts.slice(0, 3);
  const jsonLd = localBusinessJsonLd(toOpeningHoursSpecification(hours));

  return (
    <div className="space-y-20 sm:space-y-24">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />

      {/* Hero — centred column. bg-black on the image's own wrapper matches
          the banner JPG's dominant background colour (sampled: pure black
          is its single most common pixel, ~18% of the image) so its edges
          don't read as a box against the lighter #0A0B0D page canvas;
          scoped to the image's own box, not the whole section — colouring
          the full section created a seam against the header above and
          "Just In" below. Capped at the image's native 668px width, not the
          1000px originally asked for: upscaling past native resolution
          would blur it (see docs/features/public-home.md). The banner
          carries its own word-cloud texture, so the page's separate
          genre-static overlay (used only here) was removed rather than
          doubled up. */}
      <section className="relative -mx-4 overflow-hidden border-b border-hairline px-4 pb-14 pt-0 sm:pt-2">
        <div className="relative mx-auto flex max-w-2xl flex-col items-center text-center">
          <div className="mb-6 w-full max-w-[668px] bg-black">
            <Image
              src="/hero-banner.jpg"
              alt="Antenne Recordshop Tilburg — techno & electronic music"
              width={668}
              height={300}
              priority
              data-testid="hero-banner"
              className="block h-auto w-full"
            />
          </div>
          {/* Visually hidden, not display:none — the page still needs exactly
              one h1 for SEO and screen readers. The banner image above is the
              only visible brand text now, so its alt text carries that job. */}
          <h1 className="sr-only">Antenne Recordshop</h1>
          <div className="space-y-4">
            <p className="font-mono text-xs uppercase tracking-[0.08em] text-signal">
              Electronic music · vinyl &amp; tape · Tilburg
            </p>
            <p className="max-w-prose text-pretty leading-relaxed text-ink-muted">
              New releases, a deep second-hand section and independent Discogs
              stock — inside Sam-Sam vintage, run by DJ&nbsp;DMDN.
            </p>
            <div className="flex flex-wrap justify-center gap-3 pt-1">
              <Link
                href="/stock"
                className="border border-ink bg-ink px-5 py-2 font-mono text-xs font-medium uppercase tracking-[0.06em] text-canvas transition-colors duration-150 ease-out hover:border-signal hover:bg-signal"
              >
                Browse new arrivals
              </Link>
              <Link
                href="/visit"
                className="border border-hairline px-5 py-2 font-mono text-xs font-medium uppercase tracking-[0.06em] text-ink transition-colors duration-150 ease-out hover:border-signal hover:text-signal"
              >
                Plan your visit
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Just In */}
      <section className="space-y-6">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-2xl font-bold leading-[1.1] tracking-tight text-ink">Just In</h2>
          <Link
            href="/stock"
            className="font-mono text-xs uppercase tracking-[0.06em] text-ink-muted transition-colors duration-150 ease-out hover:text-signal"
          >
            New arrivals →
          </Link>
        </div>
        {products.length === 0 ? (
          <p className="font-mono text-sm text-ink-muted">
            New arrivals will appear here.{" "}
            <Link href="/stock" className="text-ink hover:text-signal">
              Browse new arrivals
            </Link>
            .
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="border-b border-hairline">
                  <tr>
                    {COLUMNS.map((col) => (
                      <th
                        key={col.key}
                        scope="col"
                        className={`px-4 py-2 font-mono text-xs uppercase tracking-[0.06em] text-ink-muted ${
                          col.hideMobile ? "hidden sm:table-cell" : ""
                        }`}
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {products.map((product) => (
                    <ProductRow key={product.id} product={product} />
                  ))}
                </tbody>
              </table>
            </div>
            <Link
              href="/stock"
              className="inline-block font-mono text-xs uppercase tracking-[0.06em] text-ink-muted transition-colors duration-150 ease-out hover:text-signal"
            >
              View all new arrivals →
            </Link>
          </>
        )}
      </section>

      {/* From the blog */}
      {posts.length > 0 && (
        <section className="space-y-6">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-2xl font-bold leading-[1.1] tracking-tight text-ink">
              From the blog
            </h2>
            <Link
              href="/blog"
              className="font-mono text-xs uppercase tracking-[0.06em] text-ink-muted transition-colors duration-150 ease-out hover:text-signal"
            >
              All posts →
            </Link>
          </div>
          <ul className="divide-y divide-hairline border-t border-hairline">
            {posts.map((post) => {
              const date = post.publishedAt ?? post.createdAt;
              return (
                <li key={post.id}>
                  <Link
                    href={`/blog/${post.slug}`}
                    className="group flex flex-col gap-1 py-4 sm:flex-row sm:items-baseline sm:gap-6"
                  >
                    <time
                      dateTime={new Date(date).toISOString()}
                      className="font-mono text-xs uppercase tracking-[0.06em] text-ink-muted sm:w-28 sm:shrink-0"
                    >
                      {postDateLabel(date)}
                    </time>
                    <span className="font-semibold text-ink transition-colors duration-150 ease-out group-hover:text-signal">
                      {post.title}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Visit teaser */}
      <section className="border border-hairline p-6">
        <h2 className="font-mono text-xs font-medium uppercase tracking-[0.06em] text-ink-muted">
          Visit
        </h2>
        <p className="mt-2 text-ink">
          Inside Sam-Sam vintage, Noordstraat 82, Tilburg.
        </p>
        <Link
          href="/visit"
          className="mt-3 inline-block font-mono text-xs uppercase tracking-[0.06em] text-ink-muted transition-colors duration-150 ease-out hover:text-signal"
        >
          Opening hours &amp; map →
        </Link>
      </section>
    </div>
  );
}
