import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: { href: string; children: React.ReactNode } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/db", () => ({
  db: { supplier: { findMany: vi.fn(), count: vi.fn() } },
}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

import AdminSuppliersPage from "@/app/admin/catalog/suppliers/page";
import { db } from "@/lib/db";
import { auth } from "@/lib/auth";

const sp = (params: Record<string, string> = {}) => ({
  searchParams: Promise.resolve(params),
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ user: { locale: "NL" } } as never);
  vi.mocked(db.supplier.count).mockResolvedValue(1 as never);
});

describe("/admin/catalog/suppliers", () => {
  it("lists suppliers by name, in Dutch", async () => {
    vi.mocked(db.supplier.findMany).mockResolvedValue([
      { id: "s1", name: "Kalahari Oyster Cult", active: true },
    ] as never);
    render(await AdminSuppliersPage(sp()));
    expect(screen.getByText("Leveranciers")).toBeInTheDocument();
    expect(screen.getByText("Kalahari Oyster Cult")).toBeInTheDocument();
  });

  // Contact and the Bestellingen/order-count column are hidden by decision
  // (data and the orders feature stay) — see
  // docs/features/order-transaction-redesign.md.
  it("no longer shows a Contact or Bestellingen/Orders column", async () => {
    vi.mocked(db.supplier.findMany).mockResolvedValue([
      { id: "s1", name: "Kalahari Oyster Cult", active: true },
    ] as never);
    render(await AdminSuppliersPage(sp()));
    expect(screen.queryByText("Contact")).not.toBeInTheDocument();
    expect(screen.queryByText("Bestellingen")).not.toBeInTheDocument();
  });

  it("shows the Dutch empty state when there are no suppliers at all", async () => {
    vi.mocked(db.supplier.findMany).mockResolvedValue([] as never);
    vi.mocked(db.supplier.count).mockResolvedValue(0 as never);
    render(await AdminSuppliersPage(sp()));
    expect(screen.getByText("Nog geen leveranciers.")).toBeInTheDocument();
  });

  it("renders in English when the admin's locale is EN", async () => {
    vi.mocked(auth).mockResolvedValue({ user: { locale: "EN" } } as never);
    vi.mocked(db.supplier.findMany).mockResolvedValue([] as never);
    vi.mocked(db.supplier.count).mockResolvedValue(0 as never);
    render(await AdminSuppliersPage(sp()));
    expect(screen.getByText("Suppliers")).toBeInTheDocument();
    expect(screen.getByText("No suppliers yet.")).toBeInTheDocument();
  });

  describe("active filter and search (reuses the catalog's in-stock filter pattern)", () => {
    it("defaults to active-only, with a status column and toggle per row", async () => {
      vi.mocked(db.supplier.findMany).mockResolvedValue([
        { id: "s1", name: "Kalahari Oyster Cult", active: true },
      ] as never);
      render(await AdminSuppliersPage(sp()));

      expect(db.supplier.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { active: true } }),
      );
      expect(screen.getByText("Status")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Actief" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      // The toggle link itself reads "Alleen actief" and is pressed by default.
      expect(screen.getByRole("link", { name: "Alleen actief" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    it("includes inactive suppliers when ?active=false is set", async () => {
      vi.mocked(db.supplier.findMany).mockResolvedValue([
        { id: "s1", name: "Kalahari Oyster Cult", active: true },
        { id: "s2", name: "Ghost Distro", active: false },
      ] as never);
      vi.mocked(db.supplier.count).mockResolvedValue(2 as never);
      render(await AdminSuppliersPage(sp({ active: "false" })));

      expect(db.supplier.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: {} }),
      );
      expect(screen.getByText("Ghost Distro")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Alleen actief" })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    });

    it("searches by name, combined with the active filter", async () => {
      vi.mocked(db.supplier.findMany).mockResolvedValue([
        { id: "s1", name: "Kalahari Oyster Cult", active: true },
      ] as never);
      render(await AdminSuppliersPage(sp({ q: "kala" })));

      expect(db.supplier.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { name: { contains: "kala", mode: "insensitive" }, active: true },
        }),
      );
      expect(screen.getByPlaceholderText("Zoek op naam…")).toHaveValue("kala");
    });

    it("shows a 'no suppliers found' message when a search/filter matches nothing but suppliers exist", async () => {
      vi.mocked(db.supplier.findMany).mockResolvedValue([] as never);
      vi.mocked(db.supplier.count).mockResolvedValue(1 as never);
      render(await AdminSuppliersPage(sp({ q: "nope" })));

      expect(screen.getByText("Geen leveranciers gevonden.")).toBeInTheDocument();
      expect(screen.queryByText("Nog geen leveranciers.")).not.toBeInTheDocument();
    });
  });
});
