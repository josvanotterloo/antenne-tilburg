import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));
vi.mock("@/lib/catalog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/catalog")>();
  return {
    ...actual,
    getArtistCatalogPage: vi.fn(),
    resolveContentsArtistLinksForProducts: vi.fn().mockResolvedValue(new Map()),
  };
});
vi.mock("@/lib/db", () => ({
  db: { artist: { findUnique: vi.fn() } },
}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn().mockResolvedValue({ user: { locale: "NL" } }),
}));

import ArtistCatalogPage from "@/app/admin/catalog/artists/[id]/page";
import { getArtistCatalogPage } from "@/lib/catalog";
import { db } from "@/lib/db";
import { notFound } from "next/navigation";

const PRODUCT = {
  id: "p1",
  productArtists: [
    { position: 0, artistId: "a1", artist: { id: "a1", name: "Jeff Mills" } },
  ],
  title: "The Bells",
  price: "19.99",
  condition: "NEW",
  quantity: 2,
  inStock: true,
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-02"),
  label: { id: "l1", name: "Axis" },
  productGenres: [],
  productType: { id: "t1", name: "12\"" },
  isVariousArtists: false,
  contents: null,
};

function call(id: string, searchParams: Record<string, string> = {}) {
  return ArtistCatalogPage({
    params: Promise.resolve({ id }),
    searchParams: Promise.resolve(searchParams),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(db.artist.findUnique).mockResolvedValue({ id: "a1", name: "Jeff Mills" } as never);
  vi.mocked(getArtistCatalogPage).mockResolvedValue({
    products: [PRODUCT] as never,
    total: 1,
    page: 1,
    pageCount: 1,
  });
});

describe("/admin/catalog/artists/[id]", () => {
  it("shows the artist's name as a heading and the product count", async () => {
    render(await call("a1"));
    expect(screen.getByRole("heading", { name: "Jeff Mills" })).toBeInTheDocument();
    expect(screen.getByText(/1 product/i)).toBeInTheDocument();
  });

  it("renders the same product table as the catalog list, defaulting to in-stock only", async () => {
    render(await call("a1"));
    expect(screen.getByText("The Bells")).toBeInTheDocument();
    expect(getArtistCatalogPage).toHaveBeenCalledWith(
      "a1",
      "Jeff Mills",
      expect.objectContaining({ onlyInStock: true }),
    );
  });

  it("includes out-of-stock products when the toggle is turned off via ?instock=false", async () => {
    await call("a1", { instock: "false" });
    expect(getArtistCatalogPage).toHaveBeenCalledWith(
      "a1",
      "Jeff Mills",
      expect.objectContaining({ onlyInStock: false }),
    );
  });

  it("404s when the artist id does not exist", async () => {
    vi.mocked(db.artist.findUnique).mockResolvedValue(null as never);
    await expect(call("missing")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("shows a back link to the catalog, preserving the ?from= search/filter state it was reached with", async () => {
    render(await call("a1", { from: "/admin/catalog?q=techno" }));
    expect(screen.getByRole("link", { name: /terug naar producten/i })).toHaveAttribute(
      "href",
      "/admin/catalog?q=techno",
    );
  });

  it("defaults the back link to the plain catalog when reached with no ?from=", async () => {
    render(await call("a1"));
    expect(screen.getByRole("link", { name: /terug naar producten/i })).toHaveAttribute(
      "href",
      "/admin/catalog",
    );
  });

  it("chains the ?from= state through a co-artist link rendered on this same page, instead of dropping it", async () => {
    vi.mocked(getArtistCatalogPage).mockResolvedValue({
      products: [
        {
          ...PRODUCT,
          productArtists: [
            { position: 0, artistId: "a1", artist: { id: "a1", name: "Jeff Mills" } },
            { position: 1, artistId: "a2", artist: { id: "a2", name: "Surgeon" } },
          ],
        },
      ] as never,
      total: 1,
      page: 1,
      pageCount: 1,
    });

    render(await call("a1", { from: "/admin/catalog?q=techno" }));

    expect(screen.getByRole("link", { name: "Surgeon" })).toHaveAttribute(
      "href",
      "/admin/catalog/artists/a2?from=%2Fadmin%2Fcatalog%2Fartists%2Fa1%3Ffrom%3D%252Fadmin%252Fcatalog%253Fq%253Dtechno",
    );
  });

  it("shows an artist-specific empty state when the artist has no products", async () => {
    vi.mocked(getArtistCatalogPage).mockResolvedValue({
      products: [],
      total: 0,
      page: 1,
      pageCount: 1,
    });
    render(await call("a1"));
    expect(
      screen.getByText(/geen producten gevonden voor deze artiest/i),
    ).toBeInTheDocument();
  });

  it("does not render a search box", async () => {
    render(await call("a1"));
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });
});
