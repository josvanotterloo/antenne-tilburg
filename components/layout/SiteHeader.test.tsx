import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

// Forwards rest props (aria-current included) — a plain href/children mock
// swallows it, which would make an aria-current assertion test the mock
// instead of SiteHeader (see docs/features/stock-nav.md, same fix there).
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
  usePathname: vi.fn(() => "/"),
}));

import { usePathname } from "next/navigation";
import { SiteHeader, isActive } from "@/components/layout/SiteHeader";

beforeEach(() => {
  vi.mocked(usePathname).mockReturnValue("/");
});

describe("SiteHeader", () => {
  it("renders the Antenne logo image in the header", () => {
    render(<SiteHeader />);
    const logo = screen.getByRole("img", { name: /antenne/i });
    expect(logo).toHaveAttribute("src", "/logo.png");
  });

  it("labels the stock nav link New Arrivals", () => {
    render(<SiteHeader />);
    expect(
      screen.getByRole("link", { name: "New Arrivals" }),
    ).toHaveAttribute("href", "/stock");
  });
});

// Path-matching rules (DESIGN.md "Navigation" + the active-nav-colour task):
// exact, sub-path (bounded by a slash, not a bare prefix), the Home edge
// case, and a trailing slash on the current path.
describe("isActive", () => {
  it("matches an exact path", () => {
    expect(isActive("/blog", "/blog")).toBe(true);
  });

  it("matches a sub-path bounded by a slash", () => {
    expect(isActive("/blog/some-post", "/blog")).toBe(true);
  });

  it("does not match a different route that merely starts with the same characters", () => {
    expect(isActive("/blogpost", "/blog")).toBe(false);
  });

  it("treats Home as active only on the exact root path, not every path", () => {
    expect(isActive("/", "/")).toBe(true);
    expect(isActive("/stock", "/")).toBe(false);
  });

  it("matches when the current path has a trailing slash the nav item's href doesn't", () => {
    expect(isActive("/blog/", "/blog")).toBe(true);
  });
});

describe("SiteHeader active nav item", () => {
  it("marks Home with aria-current on the root path, and no other item", () => {
    render(<SiteHeader />);
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Blog" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("marks Blog with aria-current on a blog post sub-path, not Home", () => {
    vi.mocked(usePathname).mockReturnValue("/blog/some-post");
    render(<SiteHeader />);
    expect(screen.getByRole("link", { name: "Blog" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute(
      "aria-current",
    );
  });
});
