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
}));
vi.mock("@/lib/catalog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/catalog")>();
  return {
    ...actual,
    getCatalogPage: vi.fn(),
    resolveContentsArtistLinksForProducts: vi.fn().mockResolvedValue(new Map()),
  };
});
vi.mock("@/lib/db", () => ({
  db: {
    artist: { findUnique: vi.fn() },
    genre: { findUnique: vi.fn() },
    label: { findUnique: vi.fn() },
    productType: { findUnique: vi.fn() },
  },
}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn().mockResolvedValue({ user: { locale: "NL" } }),
}));

import AdminCatalogPage from "@/app/admin/catalog/page";
import { getCatalogPage, resolveContentsArtistLinksForProducts } from "@/lib/catalog";
import { db } from "@/lib/db";

const DAY = 86_400_000;
const HOUR = 3_600_000;

const PRODUCT = {
  id: "p1",
  productArtists: [
    { position: 0, artistId: "a1", artist: { id: "a1", name: "Vril" } },
  ],
  title: "Torus",
  catalogNumber: "ZR-001",
  price: "24.99",
  condition: "NEW",
  quantity: 4,
  inStock: true,
  createdAt: new Date(Date.now() - 3 * DAY),
  updatedAt: new Date(Date.now() - 2 * HOUR),
  label: { id: "l1", name: "Zulema Records" },
  productGenres: [
    { position: 0, genreId: "g1", genre: { id: "g1", name: "Techno" } },
  ],
  productType: { id: "t1", name: "LP" },
  supplierId: "s1",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCatalogPage).mockResolvedValue({
    products: [PRODUCT] as never,
    total: 120,
    page: 2,
    pageCount: 3,
  });
});

describe("/admin/catalog", () => {
  it("renders products and the total count", async () => {
    const ui = await AdminCatalogPage({
      searchParams: Promise.resolve({ page: "2" }),
    });
    render(ui);
    expect(screen.getByText("Vril")).toBeInTheDocument();
    expect(screen.getByText(/120/)).toBeInTheDocument();
    // Quantity is shown, with single-click "Sell one" and "+1" actions per row.
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /verkoop één/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+1" })).toBeInTheDocument();
  });

  it("shows each row's key info at a glance, with relative dates and an edit link", async () => {
    const ui = await AdminCatalogPage({ searchParams: Promise.resolve({}) });
    render(ui);

    expect(screen.getByText("Vril")).toBeInTheDocument();
    expect(screen.getByText("Torus")).toBeInTheDocument();
    expect(screen.getByText("Zulema Records")).toBeInTheDocument();
    expect(screen.getByText("Techno")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument(); // quantity
    expect(screen.getByText(/€24\.99/)).toBeInTheDocument();

    // Relative dates: created shows age, updated is how you spot restocks.
    expect(screen.getByText(/toegevoegd 3 dagen geleden/i)).toBeInTheDocument();
    expect(screen.getByText(/bijgewerkt 2 uur geleden/i)).toBeInTheDocument();
    // Full timestamp on hover.
    expect(screen.getByText(/toegevoegd 3 dagen geleden/i)).toHaveAttribute("title");

    expect(screen.getByRole("link", { name: /bewerken/i })).toHaveAttribute(
      "href",
      "/admin/catalog/p1/edit",
    );
  });

  it("renders in English when the admin's locale is EN", async () => {
    const { auth } = await import("@/lib/auth");
    vi.mocked(auth).mockResolvedValueOnce({ user: { locale: "EN" } } as never);
    const ui = await AdminCatalogPage({ searchParams: Promise.resolve({}) });
    render(ui);
    expect(screen.getByRole("heading", { name: "Products" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /add product/i })).toBeInTheDocument();
  });

  it("does not render the product's condition", async () => {
    vi.mocked(getCatalogPage).mockResolvedValue({
      products: [{ ...PRODUCT, condition: "SECONDHAND" }] as never,
      total: 1,
      page: 1,
      pageCount: 1,
    });
    const ui = await AdminCatalogPage({ searchParams: Promise.resolve({}) });
    render(ui);
    expect(screen.queryByText("NEW")).not.toBeInTheDocument();
    expect(screen.queryByText("SECONDHAND")).not.toBeInTheDocument();
  });

  it("passes ?q= through and defaults to in-stock only", async () => {
    await AdminCatalogPage({ searchParams: Promise.resolve({ q: "vril" }) });
    expect(getCatalogPage).toHaveBeenCalledWith(
      expect.objectContaining({ q: "vril", onlyInStock: true }),
    );
  });

  it("passes onlyInStock: false when ?instock=false", async () => {
    await AdminCatalogPage({
      searchParams: Promise.resolve({ instock: "false" }),
    });
    expect(getCatalogPage).toHaveBeenCalledWith(
      expect.objectContaining({ onlyInStock: false }),
    );
  });

  it("shows an 'In stock only' toggle, on by default, linking to turn it off", async () => {
    const ui = await AdminCatalogPage({ searchParams: Promise.resolve({}) });
    render(ui);
    const toggle = screen.getByRole("link", { name: /alleen op voorraad/i });
    expect(toggle).toHaveAttribute("href", "/admin/catalog?instock=false");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
  });

  it("Clear link preserves an explicit instock=false while clearing the search text", async () => {
    const ui = await AdminCatalogPage({
      searchParams: Promise.resolve({ q: "vril", instock: "false" }),
    });
    render(ui);
    expect(screen.getByRole("link", { name: /wissen/i })).toHaveAttribute(
      "href",
      "/admin/catalog?instock=false",
    );
  });

  it("shows the toggle as off, preserving ?q=, when ?instock=false", async () => {
    const ui = await AdminCatalogPage({
      searchParams: Promise.resolve({ q: "vril", instock: "false" }),
    });
    render(ui);
    const toggle = screen.getByRole("link", { name: /alleen op voorraad/i });
    expect(toggle).toHaveAttribute("href", "/admin/catalog?q=vril");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
  });

  it("shows a print icon link with the correct href for a complete product", async () => {
    const ui = await AdminCatalogPage({ searchParams: Promise.resolve({}) });
    render(ui);
    expect(
      screen.getByRole("link", { name: /label afdrukken/i }),
    ).toHaveAttribute("href", "/api/admin/label/p1");
  });

  it("hides the print icon for a product missing required fields", async () => {
    vi.mocked(getCatalogPage).mockResolvedValue({
      products: [{ ...PRODUCT, productArtists: [] }] as never,
      total: 1,
      page: 1,
      pageCount: 1,
    });
    const ui = await AdminCatalogPage({ searchParams: Promise.resolve({}) });
    render(ui);
    expect(screen.queryByRole("link", { name: /label afdrukken/i })).toBeNull();
  });

  // The quick-add "Bestellen"/"Order" button is hidden by decision — once
  // Bestellingen's own admin page has no nav entry, there would be no way
  // to receive or manage an order it starts. OrderButton, the quick-add
  // route, and the open-order lookup all stay in the codebase, just unused
  // here. See docs/features/order-transaction-redesign.md.
  it("no longer renders an Order/Bestellen button", async () => {
    vi.mocked(getCatalogPage).mockResolvedValue({
      products: [PRODUCT] as never,
      total: 1,
      page: 1,
      pageCount: 1,
    });
    const ui = await AdminCatalogPage({ searchParams: Promise.resolve({}) });
    render(ui);
    expect(
      screen.queryByRole("button", { name: /bestellen|besteld|^order$|^ordered$/i }),
    ).not.toBeInTheDocument();
  });

  describe("reference-entity product filters", () => {
    it("passes ?labelId= through to getCatalogPage's labelId filter", async () => {
      vi.mocked(db.label.findUnique).mockResolvedValue({
        name: "Zulema Records",
      } as never);
      await AdminCatalogPage({
        searchParams: Promise.resolve({ labelId: "l1" }),
      });
      expect(getCatalogPage).toHaveBeenCalledWith(
        expect.objectContaining({ labelId: "l1" }),
      );
    });

    it("passes ?genreId= through to getCatalogPage's genreId filter", async () => {
      vi.mocked(db.genre.findUnique).mockResolvedValue({
        name: "Techno",
      } as never);
      await AdminCatalogPage({
        searchParams: Promise.resolve({ genreId: "g1" }),
      });
      expect(getCatalogPage).toHaveBeenCalledWith(
        expect.objectContaining({ genreId: "g1" }),
      );
    });

    it("passes ?artistId= through to getCatalogPage's artistIds filter", async () => {
      vi.mocked(db.artist.findUnique).mockResolvedValue({
        name: "Vril",
      } as never);
      await AdminCatalogPage({
        searchParams: Promise.resolve({ artistId: "a1" }),
      });
      expect(getCatalogPage).toHaveBeenCalledWith(
        expect.objectContaining({ artistIds: ["a1"] }),
      );
    });

    it("passes ?productTypeId= through to getCatalogPage's productTypeId filter", async () => {
      vi.mocked(db.productType.findUnique).mockResolvedValue({
        name: "LP",
      } as never);
      await AdminCatalogPage({
        searchParams: Promise.resolve({ productTypeId: "t1" }),
      });
      expect(getCatalogPage).toHaveBeenCalledWith(
        expect.objectContaining({ productTypeId: "t1" }),
      );
    });

    it("shows a 'Filtered by' banner naming the entity, with a Clear link that drops just the filter", async () => {
      vi.mocked(db.label.findUnique).mockResolvedValue({
        name: "Zulema Records",
      } as never);
      const ui = await AdminCatalogPage({
        searchParams: Promise.resolve({ labelId: "l1", q: "vril" }),
      });
      render(ui);

      expect(screen.getByText(/gefilterd op label: zulema records/i)).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: /filter wissen/i }),
      ).toHaveAttribute("href", "/admin/catalog?q=vril");
    });

    it("preserves the active filter across pagination links", async () => {
      vi.mocked(db.label.findUnique).mockResolvedValue({
        name: "Zulema Records",
      } as never);
      const ui = await AdminCatalogPage({
        searchParams: Promise.resolve({ labelId: "l1" }),
      });
      render(ui);

      expect(screen.getByRole("link", { name: /^volgende$/i })).toHaveAttribute(
        "href",
        "/admin/catalog?page=3&labelId=l1",
      );
    });

    it("shows a filter-specific empty state when the active filter matches no products", async () => {
      vi.mocked(db.label.findUnique).mockResolvedValue({
        name: "Zulema Records",
      } as never);
      vi.mocked(getCatalogPage).mockResolvedValue({
        products: [],
        total: 0,
        page: 1,
        pageCount: 1,
      });
      const ui = await AdminCatalogPage({
        searchParams: Promise.resolve({ labelId: "l1" }),
      });
      render(ui);
      expect(
        screen.getByText(/geen producten gevonden voor dit filter/i),
      ).toBeInTheDocument();
    });

    it("does not render the banner when no entity filter is active", async () => {
      const ui = await AdminCatalogPage({ searchParams: Promise.resolve({}) });
      render(ui);
      expect(screen.queryByText(/filtered by/i)).not.toBeInTheDocument();
    });
  });

  describe("per-artist links", () => {
    it("links a product's artist name to its admin artist page", async () => {
      const ui = await AdminCatalogPage({ searchParams: Promise.resolve({}) });
      render(ui);
      expect(screen.getByRole("link", { name: "Vril" })).toHaveAttribute(
        "href",
        "/admin/catalog/artists/a1?from=%2Fadmin%2Fcatalog%3Fpage%3D2",
      );
    });

    it("gives a product with several artists one link per artist", async () => {
      vi.mocked(getCatalogPage).mockResolvedValue({
        products: [
          {
            ...PRODUCT,
            productArtists: [
              { position: 0, artistId: "a1", artist: { id: "a1", name: "Vril" } },
              { position: 1, artistId: "a2", artist: { id: "a2", name: "Developer" } },
            ],
          },
        ] as never,
        total: 1,
        page: 1,
        pageCount: 1,
      });
      const ui = await AdminCatalogPage({ searchParams: Promise.resolve({}) });
      render(ui);
      expect(screen.getByRole("link", { name: "Vril" })).toHaveAttribute(
        "href",
        "/admin/catalog/artists/a1?from=%2Fadmin%2Fcatalog",
      );
      expect(screen.getByRole("link", { name: "Developer" })).toHaveAttribute(
        "href",
        "/admin/catalog/artists/a2?from=%2Fadmin%2Fcatalog",
      );
    });

    it("links a Various Artists product's own name, and links the last contents entry even though it carries a trailing period", async () => {
      vi.mocked(getCatalogPage).mockResolvedValue({
        products: [
          {
            ...PRODUCT,
            isVariousArtists: true,
            contents: "SURGEON, TERO.",
            productArtists: [
              { position: 0, artistId: "va", artist: { id: "va", name: "VARIOUS ARTISTS" } },
            ],
          },
        ] as never,
        total: 1,
        page: 1,
        pageCount: 1,
      });
      vi.mocked(resolveContentsArtistLinksForProducts).mockResolvedValueOnce(
        new Map([
          ["SURGEON", { id: "a-surgeon", name: "Surgeon" }],
          ["TERO.", { id: "a-tero", name: "TERO" }],
        ]),
      );

      const ui = await AdminCatalogPage({ searchParams: Promise.resolve({}) });
      render(ui);

      expect(screen.getByRole("link", { name: "VARIOUS ARTISTS" })).toHaveAttribute(
        "href",
        "/admin/catalog/artists/va?from=%2Fadmin%2Fcatalog",
      );
      expect(screen.getByRole("link", { name: "SURGEON" })).toHaveAttribute(
        "href",
        "/admin/catalog/artists/a-surgeon?from=%2Fadmin%2Fcatalog",
      );
      // The last entry still carries its trailing period in the raw text
      // but was resolved via the same normalization that stripped it —
      // it renders as a link to the matched artist, not plain text.
      expect(screen.getByRole("link", { name: "TERO." })).toHaveAttribute(
        "href",
        "/admin/catalog/artists/a-tero?from=%2Fadmin%2Fcatalog",
      );
    });

    it("renders an unmatched compilation contributor as plain text, not a link", async () => {
      vi.mocked(getCatalogPage).mockResolvedValue({
        products: [
          {
            ...PRODUCT,
            isVariousArtists: true,
            contents: "SOME UNKNOWN ARTIST.",
            productArtists: [
              { position: 0, artistId: "va", artist: { id: "va", name: "VARIOUS ARTISTS" } },
            ],
          },
        ] as never,
        total: 1,
        page: 1,
        pageCount: 1,
      });
      vi.mocked(resolveContentsArtistLinksForProducts).mockResolvedValueOnce(new Map());

      const ui = await AdminCatalogPage({ searchParams: Promise.resolve({}) });
      render(ui);

      expect(screen.getByText(/SOME UNKNOWN ARTIST\./)).toBeInTheDocument();
      expect(
        screen.queryByRole("link", { name: /SOME UNKNOWN ARTIST/ }),
      ).not.toBeInTheDocument();
    });
  });
});
