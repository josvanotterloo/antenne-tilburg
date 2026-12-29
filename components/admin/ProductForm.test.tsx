import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
}));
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

import { ProductForm } from "@/components/admin/ProductForm";
import { readRememberedSupplier, writeRememberedSupplier } from "@/lib/supplier-memory";
import {
  DANGLING_PRODUCT_REFERENCE_ERROR,
  DANGLING_SUPPLIER_REFERENCE_ERROR,
  INACTIVE_SUPPLIER_DUPLICATE_ERROR,
} from "@/lib/product-errors";

const PRODUCT = {
  id: "p1",
  artists: [{ id: "a1", name: "Vril" }],
  title: "Torus",
  catalogNumber: "ZR-001",
  label: { id: "l1", name: "Zulema Records" },
  genres: [{ id: "g1", name: "Techno" }],
  productType: { id: "t1", name: "LP" },
  supplier: null,
  condition: "NEW" as const,
  price: "24.99",
  quantity: 4,
  isVariousArtists: false,
  contents: null,
};

describe("ProductForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });
  afterEach(() => vi.restoreAllMocks());

  it("renders English labels and condition buttons when locale is EN", () => {
    render(<ProductForm locale="EN" />);
    expect(screen.getByText("Title")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Secondhand" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /add product/i })).toBeInTheDocument();
  });

  it("forces typed catalogue numbers to capitals, as you type (DJ DMDN requirement)", async () => {
    const user = userEvent.setup();
    render(<ProductForm locale="NL" />);
    const input = screen.getByRole("textbox", { name: /catalogusnummer/i });

    await user.type(input, "zr-001");

    expect(input).toHaveValue("ZR-001");
  });

  it("renders every field of the product", () => {
    render(<ProductForm locale="NL" />);

    expect(
      screen.getByRole("combobox", { name: /artiesten/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /titel/i })).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: /catalogusnummer/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: /label/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: /genre/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: /formaat/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nieuw" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Tweedehands" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("spinbutton", { name: /prijs/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /product toevoegen/i }),
    ).toBeInTheDocument();
  });

  it("does not render a description field — removed from the admin form, DB column and existing data untouched", () => {
    render(<ProductForm product={PRODUCT} locale="NL" />);
    expect(screen.queryByRole("textbox", { name: /beschrijving/i })).toBeNull();
  });

  it("follows the requested field order for Tab navigation: Leverancier, Label, Catalogusnummer, Artiesten group, Titel, Formaat, Genres, Conditie, Prijs, Aantal", async () => {
    const user = userEvent.setup();
    render(<ProductForm locale="NL" />);

    const expectedOrder = [
      screen.getByRole("combobox", { name: /leverancier/i }),
      screen.getByRole("combobox", { name: /^label$/i }),
      screen.getByRole("textbox", { name: /catalogusnummer/i }),
      screen.getByRole("combobox", { name: /artiesten/i }),
      screen.getByRole("checkbox", { name: /diverse artiesten/i }),
      screen.getByRole("textbox", { name: /titel/i }),
      screen.getByRole("combobox", { name: /formaat/i }),
      screen.getByRole("combobox", { name: /genres/i }),
      screen.getByRole("button", { name: "Nieuw" }),
      screen.getByRole("button", { name: "Tweedehands" }),
      screen.getByRole("spinbutton", { name: /prijs/i }),
      screen.getByRole("spinbutton", { name: /aantal/i }),
    ];

    await user.tab();
    for (const [i, el] of expectedOrder.entries()) {
      expect(document.activeElement, `tab stop ${i} (${el.getAttribute("id") ?? el.textContent})`).toBe(el);
      if (i < expectedOrder.length - 1) await user.tab();
    }
  });

  it("keeps the Various Artists toggle and its field together, right after Catalogusnummer and before Titel, when Various Artists is checked", async () => {
    const user = userEvent.setup();
    render(<ProductForm locale="NL" />);
    await user.click(screen.getByRole("checkbox", { name: /diverse artiesten/i }));

    const catalogNumber = screen.getByRole("textbox", { name: /catalogusnummer/i });
    const checkbox = screen.getByRole("checkbox", { name: /diverse artiesten/i });
    const contents = screen.getByRole("textbox", { name: /artiesten op deze release/i });
    const title = screen.getByRole("textbox", { name: /titel/i });

    const isBefore = (a: Element, b: Element) =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

    expect(isBefore(catalogNumber, checkbox)).toBe(true);
    expect(isBefore(checkbox, contents)).toBe(true);
    expect(isBefore(contents, title)).toBe(true);
  });

  it("associates labels with inputs — clicking a label focuses its field", async () => {
    const user = userEvent.setup();
    render(<ProductForm locale="NL" />);

    await user.click(screen.getByText("Artiesten"));
    expect(screen.getByRole("combobox", { name: /artiesten/i })).toHaveFocus();

    await user.click(screen.getByText("Prijs (€)"));
    expect(screen.getByRole("spinbutton", { name: /prijs/i })).toHaveFocus();
  });

  it("shows the sell-one button only when editing an existing product", () => {
    const { unmount } = render(<ProductForm product={PRODUCT} locale="NL" />);
    expect(
      screen.getByRole("button", { name: /verkoop één/i }),
    ).toBeInTheDocument();
    unmount();

    render(<ProductForm locale="NL" />);
    expect(screen.queryByRole("button", { name: /verkoop één/i })).toBeNull();
  });

  it("shows quantity as read-only text with Adjust stock, only when editing", () => {
    const { unmount } = render(<ProductForm product={PRODUCT} locale="NL" />);
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.queryByRole("spinbutton", { name: /aantal/i })).toBeNull();
    expect(screen.getByRole("button", { name: /voorraad aanpassen/i })).toBeInTheDocument();
    unmount();

    render(<ProductForm locale="NL" />);
    expect(screen.queryByRole("button", { name: /voorraad aanpassen/i })).toBeNull();
  });

  it("shows an editable quantity input, defaulting to 1, only when creating a new product", () => {
    const { unmount } = render(<ProductForm locale="NL" />);
    expect(screen.getByRole("spinbutton", { name: /aantal/i })).toHaveValue(1);
    unmount();

    render(<ProductForm product={PRODUCT} locale="NL" />);
    expect(screen.queryByRole("spinbutton", { name: /aantal/i })).toBeNull();
  });

  it("shows a +1 button next to Sell one when editing, absent when creating", () => {
    const { unmount } = render(<ProductForm product={PRODUCT} locale="NL" />);
    expect(screen.getByRole("button", { name: "+1" })).toBeInTheDocument();
    unmount();

    render(<ProductForm locale="NL" />);
    expect(screen.queryByRole("button", { name: "+1" })).toBeNull();
  });

  it("keeps Sell one and +1 independently enabled while the other is pending", async () => {
    const user = userEvent.setup();
    let resolveSell: (value: Response) => void;
    vi.spyOn(globalThis, "fetch").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSell = resolve;
        }),
    );

    render(<ProductForm product={PRODUCT} locale="NL" />);
    const sellButton = screen.getByRole("button", { name: /verkoop één/i });
    const plusOneButton = screen.getByRole("button", { name: "+1" });
    await user.click(sellButton);

    expect(sellButton).toBeDisabled();
    expect(plusOneButton).toBeEnabled();

    resolveSell!(new Response(JSON.stringify({ quantity: 3 })));
    await waitFor(() => expect(sellButton).toBeEnabled());
  });

  it("sends the entered quantity when creating a new product", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/admin/artists")) {
        return new Response(JSON.stringify([{ id: "a1", name: "Vril" }]));
      }
      if (url.startsWith("/api/admin/labels")) {
        return new Response(JSON.stringify([{ id: "l1", name: "Zulema Records" }]));
      }
      if (url.startsWith("/api/admin/genres")) {
        return new Response(JSON.stringify([{ id: "g1", name: "Techno" }]));
      }
      if (url.startsWith("/api/admin/product-types")) {
        return new Response(JSON.stringify([{ id: "t1", name: "LP" }]));
      }
      return new Response(JSON.stringify([]));
    });

    render(<ProductForm locale="NL" />);

    await user.click(screen.getByRole("combobox", { name: /artiesten/i }));
    await user.click(await screen.findByRole("option", { name: "Vril" }));
    await user.type(screen.getByRole("textbox", { name: /titel/i }), "Torus");
    await user.click(screen.getByRole("combobox", { name: /label/i }));
    await user.click(await screen.findByRole("option", { name: "Zulema Records" }));
    await user.click(screen.getByRole("combobox", { name: /genre/i }));
    await user.click(await screen.findByRole("option", { name: "Techno" }));
    await user.click(screen.getByRole("combobox", { name: /formaat/i }));
    await user.click(await screen.findByRole("option", { name: "LP" }));
    await user.type(screen.getByRole("spinbutton", { name: /prijs/i }), "24.99");

    const quantityInput = screen.getByRole("spinbutton", { name: /aantal/i });
    await user.clear(quantityInput);
    await user.type(quantityInput, "3");

    await user.click(screen.getByRole("button", { name: /product toevoegen/i }));

    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/admin/products",
        expect.objectContaining({ body: expect.stringContaining('"quantity":3') }),
      ),
    );
  });

  it("after creating a product, stays on the page, shows a confirmation with an edit link, resets every field to its defaults, and focuses the artists field", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/admin/artists")) {
        return new Response(JSON.stringify([{ id: "a1", name: "Vril" }]));
      }
      if (url.startsWith("/api/admin/labels")) {
        return new Response(JSON.stringify([{ id: "l1", name: "Zulema Records" }]));
      }
      if (url.startsWith("/api/admin/genres")) {
        return new Response(JSON.stringify([{ id: "g1", name: "Techno" }]));
      }
      if (url.startsWith("/api/admin/product-types")) {
        return new Response(JSON.stringify([{ id: "t1", name: "LP" }]));
      }
      if (url === "/api/admin/products") {
        return new Response(JSON.stringify({ id: "p99" }), { status: 201 });
      }
      return new Response(JSON.stringify([]));
    });

    render(
      <ProductForm locale="NL" defaultProductType={{ id: "t2", name: '12"' }} />,
    );

    await user.click(screen.getByRole("combobox", { name: /artiesten/i }));
    await user.click(await screen.findByRole("option", { name: "Vril" }));
    await user.type(screen.getByRole("textbox", { name: /titel/i }), "Torus");
    await user.click(screen.getByRole("combobox", { name: /label/i }));
    await user.click(await screen.findByRole("option", { name: "Zulema Records" }));
    await user.click(screen.getByRole("combobox", { name: /genre/i }));
    await user.click(await screen.findByRole("option", { name: "Techno" }));
    await user.click(screen.getByRole("combobox", { name: /formaat/i }));
    await user.click(await screen.findByRole("option", { name: "LP" }));
    await user.type(screen.getByRole("spinbutton", { name: /prijs/i }), "24.99");

    await user.click(screen.getByRole("button", { name: /product toevoegen/i }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/products",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    expect(push).not.toHaveBeenCalled();

    const confirmation = await screen.findByRole("status");
    expect(confirmation).toHaveTextContent("Vril");
    expect(confirmation).toHaveTextContent("Torus");
    expect(screen.getByRole("link", { name: /bewerken/i })).toHaveAttribute(
      "href",
      "/admin/catalog/p99/edit",
    );

    expect(screen.getByRole("textbox", { name: /titel/i })).toHaveValue("");
    expect(screen.getByRole("spinbutton", { name: /aantal/i })).toHaveValue(1);
    expect(screen.getByRole("combobox", { name: /formaat/i })).toHaveValue('12"');
    expect(screen.queryByRole("button", { name: "Verwijder Vril" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Verwijder Techno" })).toBeNull();
    expect(
      screen.getByRole("checkbox", { name: /diverse artiesten/i }),
    ).not.toBeChecked();
    expect(screen.getByRole("combobox", { name: /artiesten/i })).toHaveFocus();
  });

  it("a failed create after a successful one clears the stale confirmation instead of showing both", async () => {
    const user = userEvent.setup();
    let postCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/admin/artists")) {
        return new Response(JSON.stringify([{ id: "a1", name: "Vril" }]));
      }
      if (url.startsWith("/api/admin/labels")) {
        return new Response(JSON.stringify([{ id: "l1", name: "Zulema Records" }]));
      }
      if (url.startsWith("/api/admin/genres")) {
        return new Response(JSON.stringify([{ id: "g1", name: "Techno" }]));
      }
      if (url.startsWith("/api/admin/product-types")) {
        return new Response(JSON.stringify([{ id: "t1", name: "LP" }]));
      }
      if (url === "/api/admin/products" && (init as RequestInit).method === "POST") {
        postCalls += 1;
        if (postCalls === 1) {
          return new Response(JSON.stringify({ id: "p99" }), { status: 201 });
        }
        return new Response(JSON.stringify({ error: "Boom" }), { status: 500 });
      }
      return new Response(JSON.stringify([]));
    });

    render(<ProductForm locale="NL" />);

    async function fillAndSubmit() {
      await user.click(screen.getByRole("combobox", { name: /artiesten/i }));
      await user.click(await screen.findByRole("option", { name: "Vril" }));
      await user.type(screen.getByRole("textbox", { name: /titel/i }), "Torus");
      await user.click(screen.getByRole("combobox", { name: /label/i }));
      await user.click(await screen.findByRole("option", { name: "Zulema Records" }));
      await user.click(screen.getByRole("combobox", { name: /genre/i }));
      await user.click(await screen.findByRole("option", { name: "Techno" }));
      await user.click(screen.getByRole("combobox", { name: /formaat/i }));
      await user.click(await screen.findByRole("option", { name: "LP" }));
      await user.type(screen.getByRole("spinbutton", { name: /prijs/i }), "24.99");
      await user.click(screen.getByRole("button", { name: /product toevoegen/i }));
    }

    await fillAndSubmit();
    await screen.findByRole("status");

    await fillAndSubmit();

    await waitFor(() => expect(postCalls).toBe(2));
    await screen.findByRole("alert");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("a failed create leaves the entered data in place, shows no confirmation, and only disables Save while the request is pending", async () => {
    const user = userEvent.setup();
    let rejectCreate: (reason: unknown) => void;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/admin/artists")) {
        return new Response(JSON.stringify([{ id: "a1", name: "Vril" }]));
      }
      if (url.startsWith("/api/admin/labels")) {
        return new Response(JSON.stringify([{ id: "l1", name: "Zulema Records" }]));
      }
      if (url.startsWith("/api/admin/genres")) {
        return new Response(JSON.stringify([{ id: "g1", name: "Techno" }]));
      }
      if (url.startsWith("/api/admin/product-types")) {
        return new Response(JSON.stringify([{ id: "t1", name: "LP" }]));
      }
      if (url === "/api/admin/products") {
        return new Promise((_resolve, reject) => {
          rejectCreate = reject;
        });
      }
      return new Response(JSON.stringify([]));
    });

    render(<ProductForm locale="NL" />);

    await user.click(screen.getByRole("combobox", { name: /artiesten/i }));
    await user.click(await screen.findByRole("option", { name: "Vril" }));
    await user.type(screen.getByRole("textbox", { name: /titel/i }), "Torus");
    await user.click(screen.getByRole("combobox", { name: /label/i }));
    await user.click(await screen.findByRole("option", { name: "Zulema Records" }));
    await user.click(screen.getByRole("combobox", { name: /genre/i }));
    await user.click(await screen.findByRole("option", { name: "Techno" }));
    await user.click(screen.getByRole("combobox", { name: /formaat/i }));
    await user.click(await screen.findByRole("option", { name: "LP" }));
    await user.type(screen.getByRole("spinbutton", { name: /prijs/i }), "24.99");

    const saveButton = screen.getByRole("button", { name: /product toevoegen/i });
    await user.click(saveButton);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/products",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    expect(saveButton).toBeDisabled();

    rejectCreate!(new Error("network down"));

    await waitFor(() => expect(saveButton).toBeEnabled());
    expect(screen.getByRole("textbox", { name: /titel/i })).toHaveValue("Torus");
    expect(screen.getByRole("button", { name: "Verwijder Vril" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  // Regression: AdjustStockForm previously rendered its own <form>, nested
  // inside this component's <form> — invalid HTML that real browsers
  // silently refuse to submit (jsdom doesn't reproduce the bug, which is why
  // it shipped undetected). Asserting a single <form> in the tree, even
  // after expanding the adjust-stock UI, keeps that regression from
  // returning unnoticed.
  it("never nests a second <form> inside itself, even with Adjust stock expanded", async () => {
    const user = userEvent.setup();
    const { container } = render(<ProductForm product={PRODUCT} locale="NL" />);
    await user.click(screen.getByRole("button", { name: /voorraad aanpassen/i }));
    expect(container.querySelectorAll("form")).toHaveLength(1);
  });

  it("submits valid data and returns to the catalog", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ ok: true })));

    render(<ProductForm product={PRODUCT} locale="NL" />);
    await user.click(screen.getByRole("button", { name: /wijzigingen opslaan/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/products/p1",
        expect.objectContaining({ method: "PATCH" }),
      );
    });
    const body = JSON.parse(
      (fetchMock.mock.calls[0][1] as RequestInit).body as string,
    );
    expect(body).toMatchObject({
      artistIds: ["a1"],
      title: "Torus",
      labelId: "l1",
      genreIds: ["g1"],
      productTypeId: "t1",
      condition: "NEW",
      price: "24.99",
    });
    // Description isn't in the form — the save path must never send a key
    // the API would otherwise normalize to null, which would blank the
    // existing product's stored description (see lib/product-input.ts).
    expect(body).not.toHaveProperty("description");
    await waitFor(() => expect(push).toHaveBeenCalledWith("/admin/catalog"));
  });

  it("removing an artist chip and submitting sends the remaining artistIds", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ ok: true })));

    render(
      <ProductForm
        product={{
          ...PRODUCT,
          artists: [
            { id: "a1", name: "Vril" },
            { id: "a2", name: "Rrose" },
          ],
        }}
        locale="NL"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Verwijder Vril" }));
    await user.click(screen.getByRole("button", { name: /wijzigingen opslaan/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(
      (fetchMock.mock.calls[0][1] as RequestInit).body as string,
    );
    expect(body.artistIds).toEqual(["a2"]);
  });

  it("renders a genre multi-select, with existing genres shown as removable chips", () => {
    render(
      <ProductForm
        product={{
          ...PRODUCT,
          genres: [
            { id: "g1", name: "Techno" },
            { id: "g2", name: "House" },
          ],
        }}
        locale="NL"
      />,
    );

    expect(
      screen.getByRole("combobox", { name: /genres/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Verwijder Techno" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Verwijder House" })).toBeInTheDocument();
  });

  it("adding a second genre and submitting sends both genreIds, in pick order", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/admin/genres")) {
        return new Response(JSON.stringify([{ id: "g2", name: "House" }]));
      }
      return new Response(JSON.stringify({ ok: true }));
    });

    render(<ProductForm product={PRODUCT} locale="NL" />);

    await user.click(screen.getByRole("combobox", { name: /genres/i }));
    await user.click(await screen.findByRole("option", { name: "House" }));
    await user.click(screen.getByRole("button", { name: /wijzigingen opslaan/i }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/products/p1",
        expect.objectContaining({ method: "PATCH" }),
      ),
    );
    const call = fetchMock.mock.calls.find(([url]) => url === "/api/admin/products/p1")!;
    const body = JSON.parse((call[1] as RequestInit).body as string);
    expect(body.genreIds).toEqual(["g1", "g2"]);
  });

  it("submits supplierId: null when no supplier is picked", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/admin/artists")) {
        return new Response(JSON.stringify([{ id: "a1", name: "Vril" }]));
      }
      if (url.startsWith("/api/admin/labels")) {
        return new Response(
          JSON.stringify([{ id: "l1", name: "Zulema Records" }]),
        );
      }
      if (url.startsWith("/api/admin/genres")) {
        return new Response(JSON.stringify([{ id: "g1", name: "Techno" }]));
      }
      if (url.startsWith("/api/admin/product-types")) {
        return new Response(JSON.stringify([{ id: "t1", name: "LP" }]));
      }
      return new Response(JSON.stringify([]));
    });

    render(<ProductForm locale="NL" />);

    await user.click(screen.getByRole("combobox", { name: /artiesten/i }));
    await user.click(await screen.findByRole("option", { name: "Vril" }));

    await user.type(screen.getByRole("textbox", { name: /titel/i }), "Torus");

    await user.click(screen.getByRole("combobox", { name: /label/i }));
    await user.click(
      await screen.findByRole("option", { name: "Zulema Records" }),
    );

    await user.click(screen.getByRole("combobox", { name: /genre/i }));
    await user.click(await screen.findByRole("option", { name: "Techno" }));

    await user.click(screen.getByRole("combobox", { name: /formaat/i }));
    await user.click(await screen.findByRole("option", { name: "LP" }));

    await user.type(screen.getByRole("spinbutton", { name: /prijs/i }), "24.99");

    await user.click(screen.getByRole("button", { name: /product toevoegen/i }));

    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/admin/products",
        expect.objectContaining({
          body: expect.stringContaining('"supplierId":null'),
        }),
      ),
    );
  });

  it("prefills the supplier from the selected label when creating, without overwriting a manual pick", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/admin/labels")) {
        return new Response(
          JSON.stringify([
            { id: "l1", name: "Warp", supplierId: "s1", supplierName: "Beta Distro" },
          ]),
        );
      }
      return new Response(JSON.stringify([]));
    });

    render(<ProductForm locale="NL" />);
    await user.click(screen.getByRole("combobox", { name: /label/i }));
    await user.click(await screen.findByRole("option", { name: "Warp" }));

    expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue(
      "Beta Distro",
    );
  });

  it("keeps a manually picked supplier when a label with its own supplier is chosen afterward", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/admin/suppliers")) {
        return new Response(
          JSON.stringify([{ id: "s2", name: "Manual Distro" }]),
        );
      }
      if (url.startsWith("/api/admin/labels")) {
        return new Response(
          JSON.stringify([
            { id: "l1", name: "Warp", supplierId: "s1", supplierName: "Beta Distro" },
          ]),
        );
      }
      return new Response(JSON.stringify([]));
    });

    render(<ProductForm locale="NL" />);

    await user.click(screen.getByRole("combobox", { name: /leverancier/i }));
    await user.click(
      await screen.findByRole("option", { name: "Manual Distro" }),
    );

    await user.click(screen.getByRole("combobox", { name: /label/i }));
    await user.click(await screen.findByRole("option", { name: "Warp" }));

    expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue(
      "Manual Distro",
    );
  });

  it("Various Artists checkbox is unchecked by default, with the artist combobox visible", () => {
    render(<ProductForm locale="NL" />);
    expect(
      screen.getByRole("checkbox", { name: /diverse artiesten/i }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("combobox", { name: /artiesten/i }),
    ).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/surgeon, regis/i)).toBeNull();
  });

  it("checking Various Artists hides the artist combobox and shows the contents textarea", async () => {
    const user = userEvent.setup();
    render(<ProductForm locale="NL" />);

    await user.click(screen.getByRole("checkbox", { name: /diverse artiesten/i }));

    expect(screen.queryByRole("combobox", { name: /artiesten/i })).toBeNull();
    expect(screen.getByPlaceholderText(/surgeon, regis/i)).toBeInTheDocument();
  });

  it("forces typed release-artist text to capitals, as you type (DJ DMDN requirement)", async () => {
    const user = userEvent.setup();
    render(<ProductForm locale="NL" />);

    await user.click(screen.getByRole("checkbox", { name: /diverse artiesten/i }));
    await user.type(screen.getByPlaceholderText(/surgeon, regis/i), "surgeon, regis");

    expect(screen.getByPlaceholderText(/surgeon, regis/i)).toHaveValue("SURGEON, REGIS");
  });

  it("unchecking Various Artists after checking clears contents and restores an empty artist combobox", async () => {
    const user = userEvent.setup();
    render(<ProductForm locale="NL" />);

    const checkbox = screen.getByRole("checkbox", { name: /diverse artiesten/i });
    await user.click(checkbox);
    await user.type(
      screen.getByPlaceholderText(/surgeon, regis/i),
      "Surgeon, Regis",
    );
    await user.click(checkbox);

    expect(screen.queryByPlaceholderText(/surgeon, regis/i)).toBeNull();
    const combobox = screen.getByRole("combobox", { name: /artiesten/i });
    expect(combobox).toBeInTheDocument();
    expect(screen.queryByText("Vril")).toBeNull();
  });

  it("submits isVariousArtists and contents when the checkbox is checked", async () => {
    const user = userEvent.setup();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ ok: true })));

    render(<ProductForm product={PRODUCT} locale="NL" />);
    await user.click(screen.getByRole("checkbox", { name: /diverse artiesten/i }));
    await user.type(
      screen.getByPlaceholderText(/surgeon, regis/i),
      "Surgeon, Regis",
    );
    await user.click(screen.getByRole("button", { name: /wijzigingen opslaan/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(
      (fetchMock.mock.calls[0][1] as RequestInit).body as string,
    );
    expect(body.isVariousArtists).toBe(true);
    // Forced to capitals as you type (DJ DMDN requirement).
    expect(body.contents).toBe("SURGEON, REGIS");
  });

  it("never prefills supplier when editing an existing product, even with no supplier set", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/admin/labels")) {
        return new Response(
          JSON.stringify([
            { id: "l2", name: "Ostgut Ton", supplierId: "s1", supplierName: "Beta Distro" },
          ]),
        );
      }
      return new Response(JSON.stringify([]));
    });

    render(<ProductForm product={PRODUCT} locale="NL" />);

    await user.click(screen.getByRole("combobox", { name: /label/i }));
    await user.click(await screen.findByRole("option", { name: "Ostgut Ton" }));

    expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue("");
  });

  describe("remembered supplier", () => {
    it("pre-fills Supplier from a remembered value on mount, in create mode", () => {
      writeRememberedSupplier({ id: "s9", name: "Remembered Distro" });
      render(<ProductForm locale="NL" />);
      expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue(
        "Remembered Distro",
      );
    });

    it("ignores a remembered supplier when editing an existing product", () => {
      writeRememberedSupplier({ id: "s9", name: "Remembered Distro" });
      render(<ProductForm product={PRODUCT} locale="NL" />);
      expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue("");
    });

    it("a remembered supplier is not overwritten by a label's own default-supplier prefill", async () => {
      const user = userEvent.setup();
      writeRememberedSupplier({ id: "s9", name: "Remembered Distro" });
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.startsWith("/api/admin/labels")) {
          return new Response(
            JSON.stringify([
              { id: "l1", name: "Warp", supplierId: "s1", supplierName: "Beta Distro" },
            ]),
          );
        }
        return new Response(JSON.stringify([]));
      });

      render(<ProductForm locale="NL" />);
      await user.click(screen.getByRole("combobox", { name: /label/i }));
      await user.click(await screen.findByRole("option", { name: "Warp" }));

      expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue(
        "Remembered Distro",
      );
    });

    it("a successful create-mode save with a supplier selected remembers it for next time", async () => {
      const user = userEvent.setup();
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.startsWith("/api/admin/artists")) {
          return new Response(JSON.stringify([{ id: "a1", name: "Vril" }]));
        }
        if (url.startsWith("/api/admin/labels")) {
          return new Response(JSON.stringify([{ id: "l1", name: "Zulema Records" }]));
        }
        if (url.startsWith("/api/admin/genres")) {
          return new Response(JSON.stringify([{ id: "g1", name: "Techno" }]));
        }
        if (url.startsWith("/api/admin/product-types")) {
          return new Response(JSON.stringify([{ id: "t1", name: "LP" }]));
        }
        if (url.startsWith("/api/admin/suppliers")) {
          return new Response(JSON.stringify([{ id: "s1", name: "Beta Distro" }]));
        }
        if (url === "/api/admin/products") {
          return new Response(JSON.stringify({ id: "p99" }), { status: 201 });
        }
        return new Response(JSON.stringify([]));
      });

      render(<ProductForm locale="NL" />);

      await user.click(screen.getByRole("combobox", { name: /artiesten/i }));
      await user.click(await screen.findByRole("option", { name: "Vril" }));
      await user.type(screen.getByRole("textbox", { name: /titel/i }), "Torus");
      await user.click(screen.getByRole("combobox", { name: /label/i }));
      await user.click(await screen.findByRole("option", { name: "Zulema Records" }));
      await user.click(screen.getByRole("combobox", { name: /genre/i }));
      await user.click(await screen.findByRole("option", { name: "Techno" }));
      await user.click(screen.getByRole("combobox", { name: /formaat/i }));
      await user.click(await screen.findByRole("option", { name: "LP" }));
      await user.click(screen.getByRole("combobox", { name: /leverancier/i }));
      await user.click(await screen.findByRole("option", { name: "Beta Distro" }));
      await user.type(screen.getByRole("spinbutton", { name: /prijs/i }), "24.99");

      await user.click(screen.getByRole("button", { name: /product toevoegen/i }));

      await screen.findByRole("status");
      expect(readRememberedSupplier()).toEqual({ id: "s1", name: "Beta Distro" });
      // The rendered field, not just storage — this is the actual
      // user-facing promise of the feature, and storage alone can't catch
      // a reset-order regression that blanks the field after every save.
      expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue(
        "Beta Distro",
      );
    });

    it("the Supplier field itself is pre-filled again right after a successful save, with no reload needed", async () => {
      const user = userEvent.setup();
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.startsWith("/api/admin/artists")) {
          return new Response(JSON.stringify([{ id: "a1", name: "Vril" }]));
        }
        if (url.startsWith("/api/admin/labels")) {
          return new Response(JSON.stringify([{ id: "l1", name: "Zulema Records" }]));
        }
        if (url.startsWith("/api/admin/genres")) {
          return new Response(JSON.stringify([{ id: "g1", name: "Techno" }]));
        }
        if (url.startsWith("/api/admin/product-types")) {
          return new Response(JSON.stringify([{ id: "t1", name: "LP" }]));
        }
        if (url.startsWith("/api/admin/suppliers")) {
          return new Response(JSON.stringify([{ id: "s1", name: "Beta Distro" }]));
        }
        if (url === "/api/admin/products") {
          return new Response(JSON.stringify({ id: "p99" }), { status: 201 });
        }
        return new Response(JSON.stringify([]));
      });

      render(<ProductForm locale="NL" />);

      await user.click(screen.getByRole("combobox", { name: /artiesten/i }));
      await user.click(await screen.findByRole("option", { name: "Vril" }));
      await user.type(screen.getByRole("textbox", { name: /titel/i }), "Torus");
      await user.click(screen.getByRole("combobox", { name: /label/i }));
      await user.click(await screen.findByRole("option", { name: "Zulema Records" }));
      await user.click(screen.getByRole("combobox", { name: /genre/i }));
      await user.click(await screen.findByRole("option", { name: "Techno" }));
      await user.click(screen.getByRole("combobox", { name: /formaat/i }));
      await user.click(await screen.findByRole("option", { name: "LP" }));
      await user.click(screen.getByRole("combobox", { name: /leverancier/i }));
      await user.click(await screen.findByRole("option", { name: "Beta Distro" }));
      await user.type(screen.getByRole("spinbutton", { name: /prijs/i }), "24.99");

      await user.click(screen.getByRole("button", { name: /product toevoegen/i }));

      await screen.findByRole("status");
      // The reset after a save must not blank the field back out — it has
      // to re-apply the just-written remembered value immediately, in the
      // same mounted instance, not just on a future page load.
      expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue(
        "Beta Distro",
      );
    });

    it("a successful create-mode save with no supplier selected leaves a previously remembered value unchanged", async () => {
      const user = userEvent.setup();
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.startsWith("/api/admin/artists")) {
          return new Response(JSON.stringify([{ id: "a1", name: "Vril" }]));
        }
        if (url.startsWith("/api/admin/labels")) {
          return new Response(JSON.stringify([{ id: "l1", name: "Zulema Records" }]));
        }
        if (url.startsWith("/api/admin/genres")) {
          return new Response(JSON.stringify([{ id: "g1", name: "Techno" }]));
        }
        if (url.startsWith("/api/admin/product-types")) {
          return new Response(JSON.stringify([{ id: "t1", name: "LP" }]));
        }
        if (url === "/api/admin/products") {
          return new Response(JSON.stringify({ id: "p99" }), { status: 201 });
        }
        return new Response(JSON.stringify([]));
      });

      // Mounts with nothing remembered (Supplier starts empty), then a value
      // appears in storage as if written by an earlier, unrelated visit —
      // isolates "no supplier at submit time" from "nothing was ever
      // remembered," since the Combobox has no way to clear a selection
      // back to empty once something is picked.
      render(<ProductForm locale="NL" />);
      writeRememberedSupplier({ id: "s9", name: "Remembered Distro" });

      await user.click(screen.getByRole("combobox", { name: /artiesten/i }));
      await user.click(await screen.findByRole("option", { name: "Vril" }));
      await user.type(screen.getByRole("textbox", { name: /titel/i }), "Torus");
      await user.click(screen.getByRole("combobox", { name: /label/i }));
      await user.click(await screen.findByRole("option", { name: "Zulema Records" }));
      await user.click(screen.getByRole("combobox", { name: /genre/i }));
      await user.click(await screen.findByRole("option", { name: "Techno" }));
      await user.click(screen.getByRole("combobox", { name: /formaat/i }));
      await user.click(await screen.findByRole("option", { name: "LP" }));
      await user.type(screen.getByRole("spinbutton", { name: /prijs/i }), "24.99");

      await user.click(screen.getByRole("button", { name: /product toevoegen/i }));

      await screen.findByRole("status");
      expect(readRememberedSupplier()).toEqual({ id: "s9", name: "Remembered Distro" });
    });

    it("clears and shows a calm status notice (no alert) for a dangling remembered supplier on a failed save — other fields kept", async () => {
      const user = userEvent.setup();
      writeRememberedSupplier({ id: "s9", name: "Remembered Distro" });
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.startsWith("/api/admin/artists")) {
          return new Response(JSON.stringify([{ id: "a1", name: "Vril" }]));
        }
        if (url.startsWith("/api/admin/labels")) {
          return new Response(JSON.stringify([{ id: "l1", name: "Zulema Records" }]));
        }
        if (url.startsWith("/api/admin/genres")) {
          return new Response(JSON.stringify([{ id: "g1", name: "Techno" }]));
        }
        if (url.startsWith("/api/admin/product-types")) {
          return new Response(JSON.stringify([{ id: "t1", name: "LP" }]));
        }
        if (url.startsWith("/api/admin/suppliers")) {
          return new Response(JSON.stringify([{ id: "s1", name: "Beta Distro" }]));
        }
        if (url === "/api/admin/products") {
          return new Response(
            JSON.stringify({ error: DANGLING_SUPPLIER_REFERENCE_ERROR }),
            { status: 400 },
          );
        }
        return new Response(JSON.stringify([]));
      });

      render(<ProductForm locale="NL" />);

      await user.click(screen.getByRole("combobox", { name: /artiesten/i }));
      await user.click(await screen.findByRole("option", { name: "Vril" }));
      await user.type(screen.getByRole("textbox", { name: /titel/i }), "Torus");
      await user.click(screen.getByRole("combobox", { name: /label/i }));
      await user.click(await screen.findByRole("option", { name: "Zulema Records" }));
      await user.click(screen.getByRole("combobox", { name: /genre/i }));
      await user.click(await screen.findByRole("option", { name: "Techno" }));
      await user.click(screen.getByRole("combobox", { name: /formaat/i }));
      await user.click(await screen.findByRole("option", { name: "LP" }));
      await user.type(screen.getByRole("spinbutton", { name: /prijs/i }), "24.99");

      const saveButton = screen.getByRole("button", { name: /product toevoegen/i });
      await user.click(saveButton);

      await waitFor(() => expect(saveButton).toBeEnabled());
      expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue("");
      expect(readRememberedSupplier()).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      const notice = screen.getByRole("status");
      expect(notice).toHaveTextContent(
        "De onthouden leverancier kon niet worden gebruikt. Kies een leverancier en sla opnieuw op.",
      );
      expect(screen.getByRole("textbox", { name: /titel/i })).toHaveValue("Torus");
      expect(screen.getByRole("spinbutton", { name: /prijs/i })).toHaveValue(24.99);

      // Goes away as soon as a supplier is picked.
      await user.click(screen.getByRole("combobox", { name: /leverancier/i }));
      await user.click(await screen.findByRole("option", { name: "Beta Distro" }));
      expect(screen.queryByRole("status")).toBeNull();
    });

    it("still shows the generic alert for a dangling-reference failure that doesn't match the remembered supplier", async () => {
      const user = userEvent.setup();
      // Nothing remembered this time — a manually picked supplier (or an
      // unrelated dangling label/product type) causes the same generic
      // error, which must not be silently swallowed.
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.startsWith("/api/admin/artists")) {
          return new Response(JSON.stringify([{ id: "a1", name: "Vril" }]));
        }
        if (url.startsWith("/api/admin/labels")) {
          return new Response(JSON.stringify([{ id: "l1", name: "Zulema Records" }]));
        }
        if (url.startsWith("/api/admin/genres")) {
          return new Response(JSON.stringify([{ id: "g1", name: "Techno" }]));
        }
        if (url.startsWith("/api/admin/product-types")) {
          return new Response(JSON.stringify([{ id: "t1", name: "LP" }]));
        }
        if (url === "/api/admin/products") {
          return new Response(
            JSON.stringify({ error: DANGLING_PRODUCT_REFERENCE_ERROR }),
            { status: 400 },
          );
        }
        return new Response(JSON.stringify([]));
      });

      render(<ProductForm locale="NL" />);

      await user.click(screen.getByRole("combobox", { name: /artiesten/i }));
      await user.click(await screen.findByRole("option", { name: "Vril" }));
      await user.type(screen.getByRole("textbox", { name: /titel/i }), "Torus");
      await user.click(screen.getByRole("combobox", { name: /label/i }));
      await user.click(await screen.findByRole("option", { name: "Zulema Records" }));
      await user.click(screen.getByRole("combobox", { name: /genre/i }));
      await user.click(await screen.findByRole("option", { name: "Techno" }));
      await user.click(screen.getByRole("combobox", { name: /formaat/i }));
      await user.click(await screen.findByRole("option", { name: "LP" }));
      await user.type(screen.getByRole("spinbutton", { name: /prijs/i }), "24.99");

      await user.click(screen.getByRole("button", { name: /product toevoegen/i }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(DANGLING_PRODUCT_REFERENCE_ERROR);
    });

    it("leaves the remembered supplier untouched and shows the generic alert when the dangling reference is the label/product type, not the supplier", async () => {
      const user = userEvent.setup();
      writeRememberedSupplier({ id: "s9", name: "Remembered Distro" });
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.startsWith("/api/admin/artists")) {
          return new Response(JSON.stringify([{ id: "a1", name: "Vril" }]));
        }
        if (url.startsWith("/api/admin/labels")) {
          return new Response(JSON.stringify([{ id: "l1", name: "Zulema Records" }]));
        }
        if (url.startsWith("/api/admin/genres")) {
          return new Response(JSON.stringify([{ id: "g1", name: "Techno" }]));
        }
        if (url.startsWith("/api/admin/product-types")) {
          return new Response(JSON.stringify([{ id: "t1", name: "LP" }]));
        }
        if (url === "/api/admin/products") {
          // The remembered supplier (s9) is still selected, but this time
          // the server says it's the label or product type that's dangling
          // — a different, distinct message from DANGLING_SUPPLIER_REFERENCE_ERROR,
          // so the client must not misattribute this to the supplier.
          return new Response(
            JSON.stringify({ error: DANGLING_PRODUCT_REFERENCE_ERROR }),
            { status: 400 },
          );
        }
        return new Response(JSON.stringify([]));
      });

      render(<ProductForm locale="NL" />);

      await user.click(screen.getByRole("combobox", { name: /artiesten/i }));
      await user.click(await screen.findByRole("option", { name: "Vril" }));
      await user.type(screen.getByRole("textbox", { name: /titel/i }), "Torus");
      await user.click(screen.getByRole("combobox", { name: /label/i }));
      await user.click(await screen.findByRole("option", { name: "Zulema Records" }));
      await user.click(screen.getByRole("combobox", { name: /genre/i }));
      await user.click(await screen.findByRole("option", { name: "Techno" }));
      await user.click(screen.getByRole("combobox", { name: /formaat/i }));
      await user.click(await screen.findByRole("option", { name: "LP" }));
      await user.type(screen.getByRole("spinbutton", { name: /prijs/i }), "24.99");

      await user.click(screen.getByRole("button", { name: /product toevoegen/i }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(DANGLING_PRODUCT_REFERENCE_ERROR);
      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue(
        "Remembered Distro",
      );
      expect(readRememberedSupplier()).toEqual({ id: "s9", name: "Remembered Distro" });
    });

    it("doesn't clobber a supplier picked while the save was still pending, if it no longer matches the one that was submitted", async () => {
      const user = userEvent.setup();
      writeRememberedSupplier({ id: "s9", name: "Remembered Distro" });
      let resolvePost: (value: Response) => void;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.startsWith("/api/admin/artists")) {
          return new Response(JSON.stringify([{ id: "a1", name: "Vril" }]));
        }
        if (url.startsWith("/api/admin/labels")) {
          return new Response(JSON.stringify([{ id: "l1", name: "Zulema Records" }]));
        }
        if (url.startsWith("/api/admin/genres")) {
          return new Response(JSON.stringify([{ id: "g1", name: "Techno" }]));
        }
        if (url.startsWith("/api/admin/product-types")) {
          return new Response(JSON.stringify([{ id: "t1", name: "LP" }]));
        }
        if (url.startsWith("/api/admin/suppliers")) {
          return new Response(JSON.stringify([{ id: "s1", name: "Beta Distro" }]));
        }
        if (url === "/api/admin/products") {
          return new Promise((resolve) => {
            resolvePost = resolve;
          });
        }
        return new Response(JSON.stringify([]));
      });

      render(<ProductForm locale="NL" />);

      await user.click(screen.getByRole("combobox", { name: /artiesten/i }));
      await user.click(await screen.findByRole("option", { name: "Vril" }));
      await user.type(screen.getByRole("textbox", { name: /titel/i }), "Torus");
      await user.click(screen.getByRole("combobox", { name: /label/i }));
      await user.click(await screen.findByRole("option", { name: "Zulema Records" }));
      await user.click(screen.getByRole("combobox", { name: /genre/i }));
      await user.click(await screen.findByRole("option", { name: "Techno" }));
      await user.click(screen.getByRole("combobox", { name: /formaat/i }));
      await user.click(await screen.findByRole("option", { name: "LP" }));
      await user.type(screen.getByRole("spinbutton", { name: /prijs/i }), "24.99");

      // Submits with the remembered supplier (s9) still selected — the
      // request is left pending (resolvePost not called yet).
      await user.click(screen.getByRole("button", { name: /product toevoegen/i }));

      // While that request is still in flight, the admin picks a different,
      // perfectly valid supplier.
      await user.click(screen.getByRole("combobox", { name: /leverancier/i }));
      await user.click(await screen.findByRole("option", { name: "Beta Distro" }));
      expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue(
        "Beta Distro",
      );

      // Now the original request resolves, reporting that the *original*
      // submitted supplier (s9) was dangling.
      resolvePost!(
        new Response(
          JSON.stringify({ error: DANGLING_SUPPLIER_REFERENCE_ERROR }),
          { status: 400 },
        ),
      );

      await screen.findByRole("alert");
      // The admin's newer, unrelated choice is left alone — not clobbered
      // by a stale result for a supplier they've already moved on from.
      expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue(
        "Beta Distro",
      );
      expect(screen.queryByRole("status")).toBeNull();
      // The confirmed-dangling id is still purged from memory regardless —
      // there's no reason to keep recommending a known-bad supplier later.
      expect(readRememberedSupplier()).toBeNull();
    });
  });

  describe("Supplier quick-add", () => {
    it("clicking the + toevoegen option creates and selects the supplier immediately", async () => {
      const user = userEvent.setup();
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = String(input);
        if (url === "/api/admin/suppliers" && init?.method === "POST") {
          return new Response(
            JSON.stringify({ id: "s-new", name: "Nieuwe Distro" }),
            { status: 201 },
          );
        }
        return new Response(JSON.stringify([]));
      });

      render(<ProductForm locale="NL" />);
      const input = screen.getByRole("combobox", { name: /leverancier/i });
      await user.click(input);
      await user.type(input, "Nieuwe Distro");

      await user.click(await screen.findByTestId("combobox-quick-add"));

      await waitFor(() =>
        expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue(
          "Nieuwe Distro",
        ),
      );
    });

    it("Enter with no exact match creates and selects the supplier through the same quick-add path as clicking", async () => {
      const user = userEvent.setup();
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = String(input);
        if (url === "/api/admin/suppliers" && init?.method === "POST") {
          return new Response(
            JSON.stringify({ id: "s-new", name: "Nieuwe Distro" }),
            { status: 201 },
          );
        }
        return new Response(JSON.stringify([]));
      });

      render(<ProductForm locale="NL" />);
      const input = screen.getByRole("combobox", { name: /leverancier/i });
      await user.click(input);
      await user.type(input, "Nieuwe Distro");
      // Waits for the "+ toevoegen" option to actually render before
      // pressing Enter — otherwise Enter can race the search debounce and
      // act on stale (empty) results (tasks/lessons.md, 2026-12-07).
      await screen.findByTestId("combobox-quick-add");

      await user.keyboard("{Enter}");

      await waitFor(() =>
        expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue(
          "Nieuwe Distro",
        ),
      );
    });

    it("shows the inactive-duplicate message as a visible alert and leaves the field unselected", async () => {
      const user = userEvent.setup();
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = String(input);
        if (url === "/api/admin/suppliers" && init?.method === "POST") {
          return new Response(
            JSON.stringify({ error: INACTIVE_SUPPLIER_DUPLICATE_ERROR }),
            { status: 409 },
          );
        }
        return new Response(JSON.stringify([]));
      });

      render(<ProductForm locale="NL" />);
      const input = screen.getByRole("combobox", { name: /leverancier/i });
      await user.click(input);
      await user.type(input, "Oude Distro");

      await user.click(await screen.findByTestId("combobox-quick-add"));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        INACTIVE_SUPPLIER_DUPLICATE_ERROR,
      );
      // Nothing was actually picked — closing the field (Escape) proves it,
      // since a real selection would show that option's name instead.
      await user.keyboard("{Escape}");
      expect(screen.getByRole("combobox", { name: /leverancier/i })).toHaveValue("");
    });
  });
});
