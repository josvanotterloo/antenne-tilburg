import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn() }),
}));

import { SupplierStatusToggle } from "@/components/admin/SupplierStatusToggle";

const activeSupplier = { id: "s1", name: "Kalahari Oyster Cult", active: true };
const inactiveSupplier = { id: "s2", name: "Ghost Distro", active: false };

beforeEach(() => {
  vi.restoreAllMocks();
  refresh.mockClear();
});

describe("SupplierStatusToggle", () => {
  it("shows the current status in Dutch and flips it on click, with no confirm dialog", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);

    render(<SupplierStatusToggle supplier={activeSupplier} locale="NL" />);
    expect(screen.getByRole("button", { name: "Actief" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "Actief" }));

    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/suppliers/s1",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ name: "Kalahari Oyster Cult", active: false }),
      }),
    );
  });

  it("shows 'Niet actief' for an inactive supplier and reactivates it on click", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);

    render(<SupplierStatusToggle supplier={inactiveSupplier} locale="NL" />);
    const button = screen.getByRole("button", { name: "Niet actief" });
    expect(button).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(button);

    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/suppliers/s2",
      expect.objectContaining({
        body: JSON.stringify({ name: "Ghost Distro", active: true }),
      }),
    );
  });

  it("shows a visible error (and does not refresh) when the toggle fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({ error: "Could not save supplier" }),
      }),
    );
    render(<SupplierStatusToggle supplier={activeSupplier} locale="NL" />);
    fireEvent.click(screen.getByRole("button", { name: "Actief" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not save supplier/i);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("renders the English label when locale is EN", () => {
    render(<SupplierStatusToggle supplier={activeSupplier} locale="EN" />);
    expect(screen.getByRole("button", { name: "Active" })).toBeInTheDocument();
  });
});
