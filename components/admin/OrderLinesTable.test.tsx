import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

import { OrderLinesTable } from "@/components/admin/OrderLinesTable";
import type { OrderLineRowData } from "@/components/admin/OrderLineRow";

const LINE: OrderLineRowData = {
  id: "l1",
  productId: "p1",
  quantityOrdered: 5,
  quantityReceived: 0,
  orderStatus: "PENDING",
  createdAt: "2026-08-03T10:00:00.000Z",
  title: "Torus",
  catalogNumber: "ZR-001",
  labelName: "Zulema",
  productTypeName: "LP",
  artistNames: "Vril",
};

describe("OrderLinesTable", () => {
  it("renders a header and one row per line", () => {
    render(<OrderLinesTable lines={[LINE]} locale="NL" />);
    expect(screen.getByRole("columnheader", { name: /artiest/i })).toBeInTheDocument();
    expect(screen.getByText("Torus")).toBeInTheDocument();
  });

  it("renders the English header when locale is EN", () => {
    render(<OrderLinesTable lines={[LINE]} locale="EN" />);
    expect(screen.getByRole("columnheader", { name: /artist/i })).toBeInTheDocument();
  });

  // Regression for the received-numbers column and the (visually hidden)
  // actions column both having been named "Ontvangen"/"Receive" at one
  // point — this table's header is shared by all three orders-overview
  // tabs (by supplier, by date, flat), so proving it once here covers all
  // three, per the component's own "shared nine-column header" comment.
  it.each(["NL", "EN"] as const)(
    "gives every column header a unique accessible name (%s)",
    (locale) => {
      render(<OrderLinesTable lines={[LINE]} locale={locale} />);
      const names = screen.getAllByRole("columnheader").map((th) => th.textContent);
      expect(new Set(names).size).toBe(names.length);
    },
  );
});
