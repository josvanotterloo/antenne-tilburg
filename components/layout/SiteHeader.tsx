"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  { href: "/", label: "Home" },
  { href: "/stock", label: "New Arrivals" },
  { href: "/blog", label: "Blog" },
  { href: "/visit", label: "Visit" },
];

// Exported for its own unit tests (exact/sub-path/Home/trailing-slash).
// Sub-path match is bounded by a "/" so "/blogpost" doesn't light up the
// "/blog" item — a bare startsWith would have let that slip through.
export function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SiteHeader() {
  const pathname = usePathname() ?? "/";

  return (
    <header className="border-b border-hairline bg-canvas">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4">
        <Link href="/" className="inline-flex items-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo.png"
            alt="Antenne Tilburg"
            className="h-14 w-auto opacity-90 invert transition-opacity duration-150 ease-out mix-blend-screen hover:opacity-100"
          />
        </Link>
        <nav className="flex flex-wrap gap-x-5 gap-y-2 font-mono text-xs font-medium uppercase tracking-[0.06em]">
          {NAV.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={
                  active
                    ? // #D1574F: a muted brick-red, not a token in DESIGN.md's
                      // palette (the One Signal Rule keeps Signal as the only
                      // hue) — added here on explicit request for a second,
                      // distinct "you are here" colour. Contrast on Canvas
                      // (#0A0B0D) is ~4.86:1, clearing the 4.5:1 floor with a
                      // margin similar to Signal's own (~5.1:1). Underline
                      // kept (recoloured to match, was Signal) rather than
                      // dropped: a non-colour position cue in addition to
                      // aria-current, for low-vision/colour-blind users.
                      "border-b border-[#D1574F] pb-1 text-[#D1574F]"
                    : "pb-1 text-ink-muted transition-colors duration-150 ease-out hover:text-ink"
                }
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
