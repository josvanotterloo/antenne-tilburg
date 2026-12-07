# Combobox Enter-to-Create Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pressing Enter in a `Combobox`/`MultiCombobox` field that allows creation does what clicking the "+ Add" row does — select an exact existing match instead of duplicating it, or create through the real quick-add path — without ever submitting the surrounding form.

**Architecture:** Both primitives already compute `hasExact`/`showQuickAdd` from the fetched `items` on every render. The Enter handler's `highlight < 0` branch (currently just `return`s) gets replaced with: count exact (trim+lowercase) matches among the addable candidates, then pick/create/no-op. The highlighted-option branch is untouched (rule a). No new state, no new server calls — this only changes which already-computed values the keydown handler acts on.

**Tech Stack:** React 19 (client components), Vitest + Testing Library (unit), Playwright (one e2e tweak).

**Spec:** Given in full in the task request (rules a–f below); no separate spec doc exists for this change — this plan *is* the spec record.

## Global Constraints

- Rule (a): a highlighted option — Enter selects it. Unchanged code path.
- Rule (b): no highlight, text typed, exactly one existing entry matches the typed text exactly (trim + lowercase) — Enter selects that entry. Never create a duplicate.
- Rule (c): no highlight, text typed, no exact match — Enter creates through the exact same function the "+ Add" row's `onMouseDown` calls (`quickAdd()`), so `forceCapitals` for Artists still applies.
- Rule (d): more than one exact match — Enter does nothing; the list stays open.
- Rule (e): Enter never triggers native form submission, and is ignored while `event.nativeEvent.isComposing` is true (IME composition confirm).
- Rule (f): `allowCreate={false}` (Supplier's `Combobox`) — entirely unchanged: Enter without a highlight does nothing, regardless of matches. `MultiCombobox` has no `allowCreate` prop at all (both its callers, Artists and Genres, already allow create), so this rule only gates `Combobox`.

## Review Focus

- **IME composition (CJK/Japanese/Korean input).** Pressing Enter to confirm a composed character must not fire `quickAdd()`/`pick()` — guarded by the `isComposing` check (rule e), tested with `fireEvent.keyDown(input, { key: "Enter", isComposing: true })`.
- **Real case-collision duplicates.** Production data already has pairs like "Mr. Fingers"/"MR. FINGERS" (`tasks/todo.md`'s reference-entity backlog entry). If the server's search returns both for one query, `exactMatches.length === 2` and Enter must do nothing (rule d) — tested explicitly with two items differing only by case.
- **Already-selected exact match in `MultiCombobox`.** Typing the exact name of an artist/genre already added as a chip: that entry is excluded from `selectable` (already filtered by `ReferenceSection`'s/`ProductForm`'s existing "no duplicate chips" logic) but still present in raw `items`, so `hasExact` stays true. Enter must not re-add it as a second chip and must not create a duplicate entity — handled by computing the "create?" decision off `hasExact`/`items`, not `selectable`.
- **Supplier's `allowCreate={false}` field with typed, unmatched text and no highlight.** Must never silently create a supplier — rule f's early return, tested with the same `allowCreate={false}` Product-field shape `Combobox.test.tsx` already uses.
- **Empty query, no highlight.** Pressing Enter with nothing typed must stay a no-op (it already is, via the `filter.length === 0` guard) — one regression test per component so a future refactor can't silently start creating empty-named entries.

---

### Task 1: `Combobox` Enter-key rules (a–f)

**Files:**
- Modify: `components/ui/Combobox.tsx` (the `onKeyDown` function's `"Enter"` case only)
- Test: `components/ui/Combobox.test.tsx`

**Interfaces:**
- Consumes: existing in-scope values `highlight`, `items`, `filter`, `allowCreate`, `showQuickAdd`, `pick(option: ComboboxOption)`, `quickAdd()` — no signature changes.
- Produces: nothing new for other files; `Combobox`'s public props/behavior contract is otherwise unchanged.

- [ ] **Step 1: Write the failing tests** in `components/ui/Combobox.test.tsx`, inside the existing `describe("Combobox (server typeahead)", ...)` block (or a nested `describe("Enter key", ...)`):

```tsx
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

it("Enter with no highlight and no exact match creates through the same quick-add path as clicking it", async () => {
  const user = userEvent.setup();
  const { onChange } = setup();

  const input = screen.getByRole("combobox", { name: /genre/i });
  await user.click(input);
  await user.type(input, "Dub");
  await screen.findByText(/add "dub"/i);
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
  await screen.findAllByRole("option");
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
```

Add `fireEvent` to the existing `@testing-library/react` import.

- [ ] **Step 2: Run the new tests, confirm they fail** against the current `onKeyDown` (which just `return`s on `highlight < 0`).

Run: `npx vitest run components/ui/Combobox.test.tsx`
Expected: the 6 new cases FAIL (the multiple-exact-match and empty-query cases may already pass by coincidence — confirm each one individually).

- [ ] **Step 3: Implement the new `"Enter"` case in `components/ui/Combobox.tsx`'s `onKeyDown`**

Replace:
```ts
case "Enter":
  event.preventDefault();
  if (highlight < 0) return;
  if (highlight < items.length) pick(items[highlight]);
  else if (showQuickAdd) void quickAdd();
  break;
```
with a version that: returns early (no `preventDefault`) when `event.nativeEvent.isComposing`; otherwise calls `preventDefault()`; keeps the `highlight >= 0` branch exactly as today; and for `highlight < 0`, does nothing when `!allowCreate || filter.length === 0`, otherwise computes `items.filter((o) => o.name.toLowerCase() === filter)` and selects the single exact match, creates via `quickAdd()` when there are zero, or does nothing when there are more than one.

- [ ] **Step 4: Run the tests again, confirm they pass**

Run: `npx vitest run components/ui/Combobox.test.tsx`
Expected: PASS, including the pre-existing cases (keyboard ArrowDown+Enter, allowCreate=false quick-add hiding, etc.) still green.

- [ ] **Step 5: Commit**

```bash
git add components/ui/Combobox.tsx components/ui/Combobox.test.tsx
git commit -m "feat: Enter in Combobox selects an exact match or creates, like clicking + Add"
```

---

### Task 2: `MultiCombobox` Enter-key rules (a–e; f not applicable)

**Files:**
- Modify: `components/ui/MultiCombobox.tsx` (the `onKeyDown` function's `"Enter"` case only)
- Test: `components/ui/MultiCombobox.test.tsx`

**Interfaces:**
- Consumes: existing in-scope values `highlight`, `items`, `selectable`, `filter`, `hasExact`, `showQuickAdd`, `pick(option: ComboboxOption)`, `quickAdd()`.
- Produces: nothing new; `MultiCombobox`'s public props/behavior contract is otherwise unchanged. `allowCreate` is deliberately **not** added here — out of scope (neither existing caller, Artists or Genres, needs it; adding an unused prop would be speculative).

- [ ] **Step 1: Write the failing tests** in `components/ui/MultiCombobox.test.tsx`:

```tsx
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

it("Enter with no highlight and no exact match creates through the same quick-add path as clicking it, forceCapitals applied", async () => {
  const user = userEvent.setup();
  const { onChange } = setup({ uppercaseQuickAdd: true });

  const input = screen.getByRole("combobox", { name: /artists/i });
  await user.click(input);
  await user.type(input, "drax");
  await screen.findByText('+ Add "DRAX"');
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
  await screen.findByRole("listbox");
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
  await screen.findAllByRole("option");
  await user.keyboard("{Enter}");

  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByRole("listbox")).toBeInTheDocument();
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
```

Add `fireEvent` to the existing `@testing-library/react` import.

- [ ] **Step 2: Run the new tests, confirm they fail**

Run: `npx vitest run components/ui/MultiCombobox.test.tsx`
Expected: FAIL on the no-highlight cases (the current handler just `return`s).

- [ ] **Step 3: Implement the new `"Enter"` case in `components/ui/MultiCombobox.tsx`'s `onKeyDown`**

Replace:
```ts
case "Enter":
  event.preventDefault();
  if (highlight < 0) return;
  if (highlight < selectable.length) pick(selectable[highlight]);
  else if (showQuickAdd) void quickAdd();
  break;
```
with the same `isComposing`-guard / `preventDefault()` structure as Task 1, keeping the `highlight >= 0` branch unchanged; for `highlight < 0`, do nothing when `filter.length === 0`, otherwise compute `selectable.filter((o) => o.name.toLowerCase() === filter)`: select the single exact match, create via `quickAdd()` when `!hasExact` (no match anywhere, selected or not — this is what already gates `showQuickAdd`), or do nothing otherwise (covers both "more than one exact match" and "the only exact match is already selected").

- [ ] **Step 4: Run the tests again, confirm they pass**

Run: `npx vitest run components/ui/MultiCombobox.test.tsx`
Expected: PASS, including every pre-existing case.

- [ ] **Step 5: Commit**

```bash
git add components/ui/MultiCombobox.tsx components/ui/MultiCombobox.test.tsx
git commit -m "feat: Enter in MultiCombobox selects an exact match or creates, like clicking + Add"
```

---

### Task 3: Playwright smoke-test tweak + full verification

**Files:**
- Modify: `e2e/admin-add-product.spec.ts`

**Interfaces:**
- Consumes: Task 1/2's finished behavior (no new interface — this only changes how the existing spec drives the UI).
- Produces: nothing for later tasks.

- [ ] **Step 1: Add an `via` option to the existing `quickAdd` helper, default `"click"`, and switch only the artist call to `"enter"`**

In `quickAdd(page, fieldId, name, endpoint)`, add a 5th parameter `via: "click" | "enter" = "click"`. When `"enter"`, press `Enter` on the field instead of clicking the matching option (still awaiting the same `created` response promise first). Change only:
```ts
await quickAdd(page, "artists", artistName, "/api/admin/artists");
```
to:
```ts
await quickAdd(page, "artists", artistName, "/api/admin/artists", "enter");
```
Leave the `label`/`genres` calls on the default `"click"` — this task's scope is the one cheap addition named in the request, not re-proving every field.

- [ ] **Step 2: Assert the created artist's chip shows the forced-capitals name**

After the `quickAdd` call for artists, add:
```ts
await expect(
  page.getByRole("button", { name: `Remove ${artistName.toUpperCase()}` }),
).toBeVisible();
```
(`MultiCombobox`'s chip remove button's `aria-label` is `Remove ${option.name}` — see `components/ui/MultiCombobox.tsx`.)

- [ ] **Step 3: Run the e2e spec locally against a scratch database** (per `docs/features/e2e-smoke-test.md`'s own setup — do not run it against a shared/dev database)

Run: `npm run test:e2e` (with the scratch `DATABASE_URL`/seed env already required by `lib/assert-scratch-database.ts`)
Expected: PASS, including the new Enter-path assertion.

- [ ] **Step 4: Run the full check suite** (never a custom/partial command — use the `run-tests` skill)

Run: the `run-tests` skill.
Expected: full Vitest suite green, `tsc --noEmit` clean, lint clean, `next build` succeeds.

- [ ] **Step 5: Commit**

```bash
git add e2e/admin-add-product.spec.ts
git commit -m "test: cover Enter-to-create for artists in the add-product smoke test"
```

---

### Task 4: Record the parked-branch interaction in `tasks/todo.md`

**Files:**
- Modify: `tasks/todo.md` (the existing `feature/combobox-focus` Platform/tech-debt bullet)

**Interfaces:**
- Consumes: nothing.
- Produces: nothing — documentation only.

- [ ] **Step 1: Confirm the actual overlap** by diffing this branch against `feature/combobox-focus` on the two touched files, to state the rebase cost precisely rather than guessing:

Run: `git diff feature/combobox-focus...HEAD -- components/ui/Combobox.tsx components/ui/MultiCombobox.tsx`
Expected: shows this branch's `onKeyDown` "Enter" case changes are the only hunks; confirm they don't overlap any line `feature/combobox-focus` itself touches (per its own diff against `master`, already read during planning — it touches `onFocus`/`onClick`/`onBlur`/`close()`/mousedown handlers, never the `"Enter"` switch case).

- [ ] **Step 2: Append a short note to the existing `feature/combobox-focus` bullet** in `tasks/todo.md`'s Platform/tech debt section, stating this branch added Enter-to-create logic to both files' `onKeyDown` only, confirmed non-overlapping with `feature/combobox-focus`'s own hunks (focus/blur/mousedown), so the rebase, when it happens, should apply cleanly on this file even though both branches now touch it.

- [ ] **Step 3: Commit**

```bash
git add tasks/todo.md
git commit -m "docs: note combobox-enter-create's non-overlap with the parked combobox-focus branch"
```
