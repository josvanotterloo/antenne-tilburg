import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Combobox } from "@/components/ui/Combobox";

// Server-side dataset: the combobox fetches matches from the endpoint as the
// user types; it never receives a preloaded options list.
const SERVER = [
  { id: "1", name: "Techno" },
  { id: "2", name: "Tresor" },
  { id: "3", name: "House" },
  { id: "4", name: "Ambient" },
];

function requestedQueries(fetchMock: ReturnType<typeof vi.fn>): string[] {
  return fetchMock.mock.calls
    .filter(([, init]) => !init || !init.method || init.method === "GET")
    .map(([url]) => new URL(String(url), "http://test").searchParams.get("q"))
    .filter((q): q is string => q !== null);
}

function mockFetch(created = { id: "9", name: "Dub" }) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (url, init) => {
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

function setup(overrides: Partial<Parameters<typeof Combobox>[0]> = {}) {
  const onChange = vi.fn();
  render(
    <Combobox
      label="Genre"
      endpoint="/api/admin/genres"
      value={null}
      onChange={onChange}
      {...overrides}
    />,
  );
  return { onChange };
}

describe("Combobox (server typeahead)", () => {
  let fetchMock: ReturnType<typeof mockFetch>;

  beforeEach(() => {
    fetchMock = mockFetch();
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows the first matches on focus, before the user types", async () => {
    const user = userEvent.setup();
    setup();

    await user.click(screen.getByRole("combobox", { name: /genre/i }));

    expect(
      await screen.findByRole("option", { name: "Ambient" }),
    ).toBeInTheDocument();
    expect(requestedQueries(fetchMock)).toContain("");
  });

  it("sends extraParams alongside q on every search request", async () => {
    const user = userEvent.setup();
    setup({ extraParams: { activeOnly: "1" } });

    await user.click(screen.getByRole("combobox", { name: /genre/i }));
    await screen.findByRole("option", { name: "Ambient" });

    const [url] = fetchMock.mock.calls[0];
    const params = new URL(String(url), "http://test").searchParams;
    expect(params.get("activeOnly")).toBe("1");
    expect(params.get("q")).toBe("");
  });

  it("searches the server as the user types, debounced", async () => {
    // Fake timers: under real wall-clock timing, a slow/contended run can
    // let an intermediate keystroke's debounce window elapse before the
    // next keystroke lands, firing it early and failing the `not.toContain`
    // assertions below (flaky — see tasks/todo.md). `advanceTimers` makes
    // userEvent step the fake clock forward by exactly its own simulated
    // per-keystroke delay (not real time), so the debounce window's timing
    // relative to each keystroke is deterministic. `shouldAdvanceTime` lets
    // the fake clock also trickle forward on its own, which the final
    // `await screen.findByRole` below needs — its internal polling loop
    // runs on real timers regardless of this test's fake ones.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      setup();

      const input = screen.getByRole("combobox", { name: /genre/i });
      await user.click(input);
      await user.type(input, "tre");

      expect(
        await screen.findByRole("option", { name: "Tresor" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: "House" })).toBeNull();

      // Debounce: intermediate keystrokes never reach the server.
      const queries = requestedQueries(fetchMock);
      expect(queries).toContain("tre");
      expect(queries).not.toContain("t");
      expect(queries).not.toContain("tr");
    } finally {
      // Not just a trailing statement: if any assertion above throws,
      // skipping this would leave fake timers active for every later test
      // in the file (afterEach only calls vi.restoreAllMocks(), which
      // doesn't touch timers), turning one failure into a cascade.
      vi.useRealTimers();
    }
  });

  it("offers a quick-add when there is no exact match, then selects the created item", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();

    const input = screen.getByRole("combobox", { name: /genre/i });
    await user.click(input);
    await user.type(input, "Dub");

    const quickAdd = await screen.findByText(/add "dub"/i);
    await user.click(quickAdd);

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/genres",
      expect.objectContaining({ method: "POST" }),
    );
    expect(onChange).toHaveBeenCalledWith({ id: "9", name: "Dub" });
  });

  it("exposes the quick-add option through a stable test id, not its (locale-dependent) text", async () => {
    // ProductForm.tsx renders this row's text in Dutch for admin.locale !==
    // "EN" (the schema default) — an e2e selector matching English wording
    // breaks for every admin whose locale isn't EN. The test id must stay
    // present regardless of what `labels.quickAdd` renders.
    const user = userEvent.setup();
    setup({ labels: { quickAdd: (q) => `+ "${q}" toevoegen` } });

    const input = screen.getByRole("combobox", { name: /genre/i });
    await user.click(input);
    await user.type(input, "Dub");

    expect(await screen.findByTestId("combobox-quick-add")).toHaveTextContent(
      '+ "Dub" toevoegen',
    );
  });

  it("shows the selected option's name", () => {
    setup({ value: { id: "3", name: "House" } });
    expect(screen.getByRole("combobox", { name: /genre/i })).toHaveValue(
      "House",
    );
  });

  it("closes when the user clicks outside without selecting", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();

    const input = screen.getByRole("combobox", { name: /genre/i });
    await user.click(input);
    await screen.findByRole("listbox");

    await user.click(document.body);

    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("stays open when the user clicks inside the combobox", async () => {
    const user = userEvent.setup();
    setup();

    const input = screen.getByRole("combobox", { name: /genre/i });
    await user.click(input);
    await screen.findByRole("listbox");
    await user.click(input); // click again inside — must not close

    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("supports keyboard selection and Escape to close", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();

    const input = screen.getByRole("combobox", { name: /genre/i });
    await user.click(input);
    await screen.findByRole("option", { name: "Ambient" });
    await user.keyboard("{ArrowDown}{Enter}");

    // Options are shown in the server's (alphabetical) order.
    expect(onChange).toHaveBeenCalledWith({ id: "4", name: "Ambient" });

    await user.click(input);
    await screen.findByRole("listbox");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("hides the quick-add option when allowCreate is false", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [] }));

    render(
      <Combobox label="Product" endpoint="/api/admin/products/search" value={null} onChange={vi.fn()} allowCreate={false} />,
    );
    await user.click(screen.getByRole("combobox"));
    await user.type(screen.getByRole("combobox"), "Nonexistent Record");

    await screen.findByRole("combobox");
    expect(screen.queryByText(/\+ add/i)).toBeNull();
  });

  describe("Enter key", () => {
    it("Enter with no highlight selects the one exact match instead of creating a duplicate", async () => {
      const user = userEvent.setup();
      const { onChange } = setup();

      const input = screen.getByRole("combobox", { name: /genre/i });
      await user.click(input);
      await user.type(input, "techno"); // SERVER has "Techno", exact match case-insensitively
      await screen.findByRole("option", { name: "Techno" });
      await user.keyboard("{Enter}");

      expect(onChange).toHaveBeenCalledWith({ id: "1", name: "Techno" });
      expect(fetchMock).not.toHaveBeenCalledWith(
        "/api/admin/genres",
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("Enter does nothing while the debounced search for the current query is still pending (type then Enter immediately)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
        const { onChange } = setup();

        const input = screen.getByRole("combobox", { name: /genre/i });
        await user.click(input);
        await user.type(input, "techno");
        // Pressed before the 200ms debounce for "techno" has fired — items
        // still reflect whatever the initial empty-query fetch on focus
        // returned, not this search.
        await user.keyboard("{Enter}");

        expect(onChange).not.toHaveBeenCalled();
        expect(fetchMock).not.toHaveBeenCalledWith(
          "/api/admin/genres",
          expect.objectContaining({ method: "POST" }),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("Enter with no highlight and no exact match creates through the same quick-add path as clicking it", async () => {
      const user = userEvent.setup();
      const { onChange } = setup();

      const input = screen.getByRole("combobox", { name: /genre/i });
      await user.click(input);
      await user.type(input, "Dub");
      await screen.findByText(/add "dub"/i);
      // The "+ Add" row shows as soon as `items` has no local match, which
      // is true even before the debounced search resolves (the server has
      // no "Dub" either way) — wait out the real debounce so Enter acts on
      // the resolved search, not a pending one.
      await new Promise((resolve) => setTimeout(resolve, 250));
      await user.keyboard("{Enter}");

      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/genres",
        expect.objectContaining({ method: "POST" }),
      );
      expect(onChange).toHaveBeenCalledWith({ id: "9", name: "Dub" });
    });

    it("Enter with no highlight and more than one exact match does nothing, list stays open", async () => {
      const user = userEvent.setup();
      fetchMock.mockRestore();
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify([
            { id: "1", name: "House" },
            { id: "2", name: "HOUSE" },
          ]),
          { status: 200 },
        ),
      );
      const { onChange } = setup();

      const input = screen.getByRole("combobox", { name: /genre/i });
      await user.click(input);
      await user.type(input, "house");
      // Wait for the server matches themselves, not the quick-add row.
      await screen.findByRole("option", { name: "HOUSE" });
      await user.keyboard("{Enter}");

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByRole("listbox")).toBeInTheDocument();
    });

    it("Enter never submits the surrounding form", async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
      const onChange = vi.fn();
      render(
        <form onSubmit={onSubmit}>
          <Combobox label="Genre" endpoint="/api/admin/genres" value={null} onChange={onChange} />
        </form>,
      );

      const input = screen.getByRole("combobox", { name: /genre/i });
      await user.click(input);
      await user.type(input, "Dub");
      await screen.findByText(/add "dub"/i);
      await user.keyboard("{Enter}");

      expect(onSubmit).not.toHaveBeenCalled();
    });

    it("ignores Enter while composing (IME)", async () => {
      const user = userEvent.setup();
      const { onChange } = setup();

      const input = screen.getByRole("combobox", { name: /genre/i });
      await user.click(input);
      await user.type(input, "Dub");
      await screen.findByText(/add "dub"/i);
      fireEvent.keyDown(input, { key: "Enter", isComposing: true });

      expect(onChange).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalledWith(
        "/api/admin/genres",
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("Enter with no highlight does nothing when allowCreate is false, even with unmatched typed text", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify([]), { status: 200 }),
      );
      render(
        <Combobox label="Product" endpoint="/api/admin/products/search" value={null} onChange={onChange} allowCreate={false} />,
      );

      const input = screen.getByRole("combobox");
      await user.click(input);
      await user.type(input, "Nonexistent Record");
      await user.keyboard("{Enter}");

      expect(onChange).not.toHaveBeenCalled();
    });

    it("Enter with no highlight and an empty query is a no-op", async () => {
      const user = userEvent.setup();
      const { onChange } = setup();

      const input = screen.getByRole("combobox", { name: /genre/i });
      await user.click(input);
      await user.keyboard("{Enter}");

      expect(onChange).not.toHaveBeenCalled();
    });
  });

  describe("labels override", () => {
    it("uses the overridden placeholder instead of the default English one", () => {
      setup({ labels: { placeholder: "Kies genre" } });
      expect(screen.getByRole("combobox", { name: /genre/i })).toHaveAttribute(
        "placeholder",
        "Kies genre",
      );
    });

    it("uses the overridden quick-add text, built from the typed query", async () => {
      const user = userEvent.setup();
      setup({ labels: { quickAdd: (q) => `"${q}" toevoegen` } });

      const input = screen.getByRole("combobox", { name: /genre/i });
      await user.click(input);
      await user.type(input, "Dub");

      expect(await screen.findByText('"Dub" toevoegen')).toBeInTheDocument();
    });

    it("uses the overridden search-error text", async () => {
      const user = userEvent.setup();
      vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network"));
      setup({ labels: { searchError: "Kon geen suggesties laden." } });

      const input = screen.getByRole("combobox", { name: /genre/i });
      await user.click(input);
      await user.type(input, "x");

      expect(await screen.findByText("Kon geen suggesties laden.")).toBeInTheDocument();
    });
  });
});
