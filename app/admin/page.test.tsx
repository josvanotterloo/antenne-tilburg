import { describe, it, expect, vi } from "vitest";

const { redirect } = vi.hoisted(() => ({ redirect: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect }));

import AdminIndexPage from "@/app/admin/page";

describe("AdminIndexPage", () => {
  it("redirects to the new-product form", () => {
    AdminIndexPage();
    expect(redirect).toHaveBeenCalledWith("/admin/catalog/new");
  });
});
