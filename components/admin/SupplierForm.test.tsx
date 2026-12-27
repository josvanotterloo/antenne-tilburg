import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));

import { SupplierForm } from "@/components/admin/SupplierForm";

beforeEach(() => vi.clearAllMocks());

describe("SupplierForm", () => {
  it("renders Dutch field labels and the Dutch create button by default", () => {
    render(<SupplierForm locale="NL" />);
    expect(screen.getByRole("textbox", { name: "Naam" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Leverancier aanmaken" })).toBeInTheDocument();
  });

  it("renders English field labels and button when locale is EN", () => {
    render(<SupplierForm locale="EN" />);
    expect(screen.getByRole("textbox", { name: "Name" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create supplier" })).toBeInTheDocument();
  });

  // Contact field hidden by decision (the Supplier.contact column and its
  // API handling stay) — see docs/features/order-transaction-redesign.md.
  it("no longer has a Contact field", () => {
    render(<SupplierForm locale="NL" />);
    expect(
      screen.queryByRole("textbox", { name: /contact/i }),
    ).not.toBeInTheDocument();
  });

  it("submits and returns to the supplier list", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) }));

    render(<SupplierForm locale="NL" />);
    await user.type(screen.getByRole("textbox", { name: "Naam" }), "Kalahari Oyster Cult");
    await user.click(screen.getByRole("button", { name: "Leverancier aanmaken" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/admin/catalog/suppliers"));
  });

  it("edit mode PATCHes the existing supplier and shows the Dutch 'save changes' label", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", fetchMock);

    render(<SupplierForm locale="NL" supplier={{ id: "s1", name: "X", active: true }} />);
    expect(screen.getByRole("button", { name: "Wijzigingen opslaan" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Wijzigingen opslaan" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/suppliers/s1",
        expect.objectContaining({ method: "PATCH" }),
      ),
    );
  });

  describe("active checkbox", () => {
    it("defaults to checked (active) for a new supplier", () => {
      render(<SupplierForm locale="NL" />);
      expect(screen.getByRole("checkbox", { name: "Actief" })).toBeChecked();
    });

    it("reflects an inactive existing supplier as unchecked", () => {
      render(<SupplierForm locale="NL" supplier={{ id: "s1", name: "X", active: false }} />);
      expect(screen.getByRole("checkbox", { name: "Actief" })).not.toBeChecked();
    });

    it("sends the current checkbox state as `active` on submit", async () => {
      const user = userEvent.setup();
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
      vi.stubGlobal("fetch", fetchMock);

      render(<SupplierForm locale="NL" supplier={{ id: "s1", name: "X", active: true }} />);
      await user.click(screen.getByRole("checkbox", { name: "Actief" }));
      await user.click(screen.getByRole("button", { name: "Wijzigingen opslaan" }));

      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
          "/api/admin/suppliers/s1",
          expect.objectContaining({ body: JSON.stringify({ name: "X", active: false }) }),
        ),
      );
    });

    it("renders the English 'Active' label when locale is EN", () => {
      render(<SupplierForm locale="EN" />);
      expect(screen.getByRole("checkbox", { name: "Active" })).toBeInTheDocument();
    });
  });
});
