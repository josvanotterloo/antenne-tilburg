import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/lib/db", () => ({
  db: {
    productType: { findUnique: vi.fn() },
  },
}));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn().mockResolvedValue({ user: { locale: "NL" } }),
}));

import NewProductPage from "@/app/admin/catalog/new/page";
import { db } from "@/lib/db";

describe("NewProductPage", () => {
  it("preselects the 12\" product type by default", async () => {
    vi.mocked(db.productType.findUnique).mockResolvedValue({
      id: "t2",
      name: '12"',
    } as never);

    const ui = await NewProductPage();
    render(ui);

    expect(screen.getByRole("combobox", { name: /formaat/i })).toHaveValue(
      '12"',
    );
  });

  it("leaves the product type unpicked if the 12\" reference row is missing", async () => {
    vi.mocked(db.productType.findUnique).mockResolvedValue(null);

    const ui = await NewProductPage();
    render(ui);

    expect(screen.getByRole("combobox", { name: /formaat/i })).toHaveValue(
      "",
    );
  });
});
