import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { MultiCombobox } from "@/components/ui/MultiCombobox";

// Server-side dataset: matches are fetched from the endpoint as the user
// types; the component never receives a preloaded options list.
const SERVER = [
  { id: "1", name: "Jeff Mills" },
  { id: "2", name: "Surgeon" },
  { id: "3", name: "Vril" },
];

function mockFetch(created = { id: "9", name: "Drax" }) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (init?.method === "POST") {
      return new Response(JSON.stringify(created), { status: 201 });
    }
    const q = (
      new URL(String(url), "http://test").searchParams.get("q") ?? ""
    ).toLowerCase();
    const matches = SERVER.filter((o) => o.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 20);
    return new Response(JSON.stringify(matches), { status: 200 });
  }) as unknown as ReturnType<typeof vi.fn>;
}

function setup(overrides: Partial<Parameters<typeof MultiCombobox>[0]> = {}) {
  const onChange = vi.fn();
  const utils = render(
    <MultiCombobox
      label="Artists"
      endpoint="/api/admin/artists"
      selected={[]}
      onChange={onChange}
      {...overrides}
    />,
  );
  return { onChange, ...utils };
}

describe("MultiCombobox", () => {
  let fetchMock: ReturnType<typeof mockFetch>;

  beforeEach(() => {
    fetchMock = mockFetch();
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows the first matches on focus", async () => {
    const user = userEvent.setup();
    setup();

    await user.click(screen.getByRole("combobox", { name: /artists/i }));

    expect(
      await screen.findByRole("option", { name: "Jeff Mills" }),
    ).toBeInTheDocument();
  });

  it("adds a selected option as a chip and clears the search", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await user.click(await screen.findByRole("option", { name: "Vril" }));

    expect(onChange).toHaveBeenCalledWith([{ id: "3", name: "Vril" }]);
  });

  it("appends a second selection after the first, preserving order", async () => {
    const user = userEvent.setup();
    const { onChange, rerender } = setup({
      selected: [{ id: "3", name: "Vril" }],
    });

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await user.click(await screen.findByRole("option", { name: "Jeff Mills" }));

    expect(onChange).toHaveBeenCalledWith([
      { id: "3", name: "Vril" },
      { id: "1", name: "Jeff Mills" },
    ]);
    void rerender;
  });

  it("renders a removable chip per selected artist, in order", () => {
    setup({
      selected: [
        { id: "1", name: "Jeff Mills" },
        { id: "2", name: "Surgeon" },
      ],
    });

    const chips = screen.getAllByRole("button", { name: /remove/i });
    expect(chips.map((c) => c.getAttribute("aria-label"))).toEqual([
      "Remove Jeff Mills",
      "Remove Surgeon",
    ]);
  });

  it("moving the second chip up swaps it with the first (position is load-bearing)", async () => {
    const user = userEvent.setup();
    const { onChange } = setup({
      selected: [
        { id: "1", name: "Jeff Mills" },
        { id: "2", name: "Surgeon" },
      ],
    });

    await user.click(screen.getByRole("button", { name: "Move Surgeon up" }));

    expect(onChange).toHaveBeenCalledWith([
      { id: "2", name: "Surgeon" },
      { id: "1", name: "Jeff Mills" },
    ]);
  });

  it("moving the first chip down swaps it with the second", async () => {
    const user = userEvent.setup();
    const { onChange } = setup({
      selected: [
        { id: "1", name: "Jeff Mills" },
        { id: "2", name: "Surgeon" },
      ],
    });

    await user.click(
      screen.getByRole("button", { name: "Move Jeff Mills down" }),
    );

    expect(onChange).toHaveBeenCalledWith([
      { id: "2", name: "Surgeon" },
      { id: "1", name: "Jeff Mills" },
    ]);
  });

  it("disables move-up on the first chip and move-down on the last", () => {
    setup({
      selected: [
        { id: "1", name: "Jeff Mills" },
        { id: "2", name: "Surgeon" },
      ],
    });

    expect(screen.getByRole("button", { name: "Move Jeff Mills up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Surgeon down" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Jeff Mills down" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Move Surgeon up" })).toBeEnabled();
  });

  it("does not render reorder buttons with only one artist selected", () => {
    setup({ selected: [{ id: "1", name: "Jeff Mills" }] });
    expect(screen.queryByRole("button", { name: /^Move /i })).toBeNull();
  });

  it("removing a chip calls onChange with that artist excluded, others preserved in order", async () => {
    const user = userEvent.setup();
    const { onChange } = setup({
      selected: [
        { id: "1", name: "Jeff Mills" },
        { id: "2", name: "Surgeon" },
      ],
    });

    await user.click(screen.getByRole("button", { name: "Remove Jeff Mills" }));

    expect(onChange).toHaveBeenCalledWith([{ id: "2", name: "Surgeon" }]);
  });

  it("excludes already-selected artists from the dropdown", async () => {
    const user = userEvent.setup();
    setup({ selected: [{ id: "3", name: "Vril" }] });

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await screen.findByRole("option", { name: "Jeff Mills" });

    expect(screen.queryByRole("option", { name: "Vril" })).toBeNull();
  });

  it("blocks submission (native required) when required and nothing is selected", () => {
    const { container } = setup({ required: true, selected: [] });
    const proxy = container.querySelector(
      'input[aria-hidden="true"]',
    ) as HTMLInputElement;
    expect(proxy).not.toBeNull();
    expect(proxy.checkValidity()).toBe(false);
  });

  it("the required proxy becomes valid once at least one artist is selected", () => {
    const { container } = setup({
      required: true,
      selected: [{ id: "3", name: "Vril" }],
    });
    const proxy = container.querySelector(
      'input[aria-hidden="true"]',
    ) as HTMLInputElement;
    expect(proxy.checkValidity()).toBe(true);
  });

  it("does not render the required proxy when required is not set", () => {
    const { container } = setup({ selected: [] });
    expect(container.querySelector('input[aria-hidden="true"]')).toBeNull();
  });

  it("quick-adds a new artist and appends it to the selection", async () => {
    const user = userEvent.setup();
    const { onChange } = setup({ selected: [{ id: "3", name: "Vril" }] });

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await user.type(input, "Drax");

    const quickAdd = await screen.findByText(/add "drax"/i);
    await user.click(quickAdd);

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/artists",
      expect.objectContaining({ method: "POST" }),
    );
    expect(onChange).toHaveBeenCalledWith([
      { id: "3", name: "Vril" },
      { id: "9", name: "Drax" },
    ]);
  });

  it("exposes the quick-add option through a stable test id, not its (locale-dependent) text", async () => {
    // ProductForm.tsx renders this row's text in Dutch for admin.locale !==
    // "EN" (the schema default) — an e2e selector matching English wording
    // breaks for every admin whose locale isn't EN. The test id must stay
    // present regardless of what `labels.quickAdd` renders.
    const user = userEvent.setup();
    setup({
      selected: [],
      labels: { quickAdd: (q) => `+ "${q}" toevoegen` },
    });

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await user.type(input, "Drax");

    expect(await screen.findByTestId("combobox-quick-add")).toHaveTextContent(
      '+ "Drax" toevoegen',
    );
  });

  it("forces the quick-add name to capitals in the row text and the POST body when uppercaseQuickAdd is set (Artists only)", async () => {
    const user = userEvent.setup();
    setup({ uppercaseQuickAdd: true });

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await user.type(input, "drax");

    expect(await screen.findByText('+ Add "DRAX"')).toBeInTheDocument();
    await user.click(screen.getByText('+ Add "DRAX"'));

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/artists",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ name: "DRAX" }) }),
    );
  });

  it("leaves the quick-add name untouched when uppercaseQuickAdd is absent (Genres default)", async () => {
    const user = userEvent.setup();
    setup();

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await user.type(input, "drax");

    expect(await screen.findByText('+ Add "drax"')).toBeInTheDocument();
  });

  it("Enter with a highlighted option selects it, unchanged", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await screen.findByRole("option", { name: "Jeff Mills" });
    await user.keyboard("{ArrowDown}{Enter}");

    expect(onChange).toHaveBeenCalledWith([{ id: "1", name: "Jeff Mills" }]);
  });

  it("Enter with no highlight selects the one exact match instead of creating a duplicate", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await user.type(input, "surgeon");
    await screen.findByRole("option", { name: "Surgeon" });
    await user.keyboard("{Enter}");

    expect(onChange).toHaveBeenCalledWith([{ id: "2", name: "Surgeon" }]);
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/api/admin/artists",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("Enter does nothing while the debounced search for the current query is still pending (type then Enter immediately)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const { onChange } = setup();

      const input = screen.getByRole("combobox", { name: /artists/i });
      await user.click(input);
      await user.type(input, "surgeon");
      // Pressed before the 200ms debounce for "surgeon" has fired — items
      // still reflect whatever the initial empty-query fetch on focus
      // returned, not this search.
      await user.keyboard("{Enter}");

      expect(onChange).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalledWith(
        "/api/admin/artists",
        expect.objectContaining({ method: "POST" }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("Enter with no highlight and no exact match creates through the same quick-add path as clicking it, forceCapitals applied", async () => {
    const user = userEvent.setup();
    const { onChange } = setup({ uppercaseQuickAdd: true });

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await user.type(input, "drax");
    await screen.findByText('+ Add "DRAX"');
    // The "+ Add" row shows as soon as `items` has no local match, which is
    // true even before the debounced search resolves (the server has no
    // "drax" either way) — wait out the real debounce so Enter acts on the
    // resolved search, not a pending one.
    await new Promise((resolve) => setTimeout(resolve, 250));
    await user.keyboard("{Enter}");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/artists",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ name: "DRAX" }) }),
    );
    expect(onChange).toHaveBeenCalledWith([{ id: "9", name: "Drax" }]);
  });

  it("Enter with no highlight does nothing when the only exact match is already selected", async () => {
    const user = userEvent.setup();
    const { onChange } = setup({ selected: [{ id: "2", name: "Surgeon" }] });

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await user.type(input, "surgeon");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    await user.keyboard("{Enter}");

    expect(onChange).not.toHaveBeenCalled();
  });

  it("Enter with no highlight and more than one exact match does nothing, list stays open", async () => {
    const user = userEvent.setup();
    fetchMock.mockRestore();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify([
          { id: "1", name: "Vril" },
          { id: "2", name: "VRIL" },
        ]),
        { status: 200 },
      ),
    );
    const { onChange } = setup();

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await user.type(input, "vril");
    await screen.findByRole("option", { name: "Vril" });
    await user.keyboard("{Enter}");

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("Enter with no highlight does nothing when the one unselected exact match is a case-variant duplicate of an already-selected chip", async () => {
    const user = userEvent.setup();
    fetchMock.mockRestore();
    const postSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify([
          { id: "1", name: "Mr. Fingers" },
          { id: "2", name: "MR. FINGERS" },
        ]),
        { status: 200 },
      ),
    );
    const { onChange } = setup({
      selected: [{ id: "1", name: "Mr. Fingers" }],
    });

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await user.type(input, "mr. fingers");
    await screen.findByRole("option", { name: "MR. FINGERS" });
    await user.keyboard("{Enter}");

    expect(onChange).not.toHaveBeenCalled();
    expect(postSpy).not.toHaveBeenCalledWith(
      "/api/admin/artists",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("Enter never submits the surrounding form", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <MultiCombobox label="Artists" endpoint="/api/admin/artists" selected={[]} onChange={vi.fn()} />
      </form>,
    );

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await user.type(input, "Drax");
    await screen.findByText(/add "drax"/i);
    await user.keyboard("{Enter}");

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("ignores Enter while composing (IME)", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await user.type(input, "Drax");
    await screen.findByText(/add "drax"/i);
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });

    expect(onChange).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/api/admin/artists",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("Enter with no highlight and an empty query is a no-op", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();

    const input = screen.getByRole("combobox", { name: /artists/i });
    await user.click(input);
    await user.keyboard("{Enter}");

    expect(onChange).not.toHaveBeenCalled();
  });

  describe("labels override", () => {
    it("uses the overridden placeholder instead of the default English one", () => {
      setup({ labels: { placeholder: "Artiesten toevoegen" } });
      expect(screen.getByRole("combobox", { name: /artists/i })).toHaveAttribute(
        "placeholder",
        "Artiesten toevoegen",
      );
    });

    it("uses the overridden move/remove aria-labels, built from the chip's name", () => {
      setup({
        selected: [
          { id: "1", name: "Jeff Mills" },
          { id: "2", name: "Surgeon" },
        ],
        labels: {
          moveUp: (name) => `Verplaats ${name} omhoog`,
          moveDown: (name) => `Verplaats ${name} omlaag`,
          remove: (name) => `Verwijder ${name}`,
        },
      });

      expect(
        screen.getByRole("button", { name: "Verplaats Surgeon omhoog" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Verplaats Jeff Mills omlaag" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Verwijder Jeff Mills" })).toBeInTheDocument();
    });
  });
});
