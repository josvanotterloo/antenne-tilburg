"use client";

import { useEffect, useId, useRef, useState } from "react";

import { apiSend } from "@/lib/api-client";
import { useAsyncAction } from "@/lib/use-async-action";
import type { ComboboxLabels, ComboboxOption } from "@/components/ui/Combobox";
import { forceCapitals } from "@/lib/force-capitals";
import { decideEnterMatch } from "@/lib/combobox-match";

// Adds the two chip-only actions (reorder, remove) to Combobox's label set —
// all still optional, so every existing caller keeps the current English
// text unchanged.
export interface MultiComboboxLabels extends ComboboxLabels {
  moveUp?: (name: string) => string;
  moveDown?: (name: string) => string;
  remove?: (name: string) => string;
}

export interface MultiComboboxProps {
  label: string;
  // Reference API base (e.g. /api/admin/artists): GET ?q= searches, POST creates.
  endpoint: string;
  selected: ComboboxOption[];
  onChange: (options: ComboboxOption[]) => void;
  id?: string;
  required?: boolean;
  labels?: MultiComboboxLabels;
  // Forces the quick-add name to capitals, both in the "+ Add" row text and
  // the POST body (DJ DMDN requirement) — Artists only. Default false: this
  // component is also used for Genres, which must stay unaffected. Doesn't
  // rework the live query/filter state itself — see force-capitals.ts and
  // docs/features/uppercase-names.md for why.
  uppercaseQuickAdd?: boolean;
}

const SEARCH_DEBOUNCE_MS = 200;

// Multi-select combobox with server-side typeahead: same search/quick-add
// behaviour as Combobox, but each pick appends to `selected` (shown as
// removable chips, in selection order) instead of replacing a single value.
// Kept as its own component rather than overloading Combobox, whose
// single-select contract (value/onChange) is relied on by its three existing
// usages and their tests.
export function MultiCombobox({
  label,
  endpoint,
  selected,
  onChange,
  id,
  required,
  labels,
  uppercaseQuickAdd,
}: MultiComboboxProps) {
  const listboxId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<ComboboxOption[]>([]);
  const [highlight, setHighlight] = useState(-1);
  const [searchError, setSearchError] = useState<string | null>(null);
  const { pending: busy, error: createError, run } = useAsyncAction();

  const filter = query.trim().toLowerCase();
  const searchSeq = useRef(0);
  // True from the moment a query change schedules a debounced search until
  // that search resolves — lets Enter tell "items matches this query" apart
  // from "items is still whatever an earlier query left behind". Read only
  // by the Enter handler, never rendered, so a ref (not state) is correct.
  const searchPending = useRef(false);
  const selectedIds = new Set(selected.map((o) => o.id));

  useEffect(() => {
    if (!open) return;
    const seq = ++searchSeq.current;
    searchPending.current = true;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `${endpoint}?q=${encodeURIComponent(query.trim())}`,
        );
        if (!res.ok) throw new Error();
        const matches = (await res.json()) as ComboboxOption[];
        if (seq === searchSeq.current) {
          setItems(matches);
          setSearchError(null);
          searchPending.current = false;
        }
      } catch {
        if (seq === searchSeq.current) {
          setSearchError(
            labels?.searchError ?? "Couldn't load suggestions. Keep typing to retry.",
          );
          searchPending.current = false;
        }
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [open, query, endpoint, labels?.searchError]);

  // Already-selected artists don't show up again in the dropdown.
  const selectable = items.filter((o) => !selectedIds.has(o.id));
  const hasExact = items.some((o) => o.name.toLowerCase() === filter);
  const showQuickAdd = filter.length > 0 && !hasExact;
  const itemCount = selectable.length + (showQuickAdd ? 1 : 0);

  function close() {
    setOpen(false);
    setQuery("");
    setHighlight(-1);
  }

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) close();
    }
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [open]);

  function pick(option: ComboboxOption) {
    onChange([...selected, option]);
    close();
  }

  function remove(id: string) {
    onChange(selected.filter((o) => o.id !== id));
  }

  // Selection order is load-bearing (position 0 becomes the primary artist —
  // see Product.primaryArtistName), so a misordered pick needs a fix short of
  // removing and re-adding everything after it.
  function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= selected.length) return;
    const next = [...selected];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  }

  function quickAdd() {
    const rawName = query.trim();
    if (!rawName || busy) return;
    const name = uppercaseQuickAdd ? forceCapitals(rawName) : rawName;
    run(async () => {
      const created = await apiSend<ComboboxOption>(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      pick(created);
    });
  }

  function onKeyDown(event: React.KeyboardEvent) {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setOpen(true);
        setHighlight((h) => Math.min(h + 1, itemCount - 1));
        break;
      case "ArrowUp":
        event.preventDefault();
        setHighlight((h) => Math.max(h - 1, 0));
        break;
      case "Enter":
        if (event.nativeEvent.isComposing) return;
        event.preventDefault();
        if (highlight >= 0) {
          if (highlight < selectable.length) pick(selectable[highlight]);
          else if (showQuickAdd) void quickAdd();
        } else if (filter.length > 0 && !searchPending.current) {
          // Exact-match count is taken over all `items`, not just
          // `selectable` — a legacy case-variant duplicate (e.g. chip
          // "Mr. Fingers" already selected, "MR. FINGERS" still selectable
          // from the same search) must still do nothing (more than one
          // exact match: list stays open), not be treated as the sole
          // selectable match and picked.
          const decision = decideEnterMatch(filter, items, selectedIds);
          if (decision.action === "create") void quickAdd();
          else if (decision.action === "select") pick(decision.option);
          // decision.action === "none": do nothing, list stays open.
        }
        break;
      case "Escape":
        event.preventDefault();
        close();
        break;
    }
  }

  const error = createError ?? searchError;

  return (
    <div ref={rootRef} className="relative">
      {selected.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5">
          {selected.map((option, index) => (
            <li
              key={option.id}
              className="flex items-center gap-1 rounded border border-admin-hairline bg-admin-raised px-2 py-0.5 text-sm"
            >
              {selected.length > 1 && (
                <button
                  type="button"
                  aria-label={labels?.moveUp ? labels.moveUp(option.name) : `Move ${option.name} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                  className="text-admin-ink-muted hover:text-admin-ink disabled:opacity-30"
                >
                  ↑
                </button>
              )}
              {option.name}
              {selected.length > 1 && (
                <button
                  type="button"
                  aria-label={
                    labels?.moveDown ? labels.moveDown(option.name) : `Move ${option.name} down`
                  }
                  disabled={index === selected.length - 1}
                  onClick={() => move(index, 1)}
                  className="text-admin-ink-muted hover:text-admin-ink disabled:opacity-30"
                >
                  ↓
                </button>
              )}
              <button
                type="button"
                aria-label={labels?.remove ? labels.remove(option.name) : `Remove ${option.name}`}
                onClick={() => remove(option.id)}
                className="text-admin-ink-muted hover:text-red-400"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <input
        id={id}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listboxId}
        aria-required={required && selected.length === 0}
        autoComplete="off"
        value={query}
        placeholder={labels?.placeholder ?? `Add ${label.toLowerCase()}`}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setHighlight(-1);
        }}
        onKeyDown={onKeyDown}
        className="w-full rounded border border-admin-hairline px-2 py-1 text-sm"
      />

      {required && (
        // The visible search input's value is just the in-progress query
        // text, not a proxy for "has a selection" — a native `required` on
        // it would incorrectly block submission whenever the search box is
        // empty, even with artists already selected. This hidden input is a
        // real, browser-enforced native validity check tied to selection
        // state instead (Combobox's single-select `required` transfers
        // directly since that input's own value IS the selection; this one
        // doesn't).
        <input
          type="text"
          required
          aria-hidden="true"
          tabIndex={-1}
          value={selected.length > 0 ? "x" : ""}
          // Not readOnly/disabled: both are "barred from constraint
          // validation" per the HTML spec, which would make `required` on
          // this input inert. onChange is a no-op instead — sr-only +
          // tabIndex=-1 already keep a real user from reaching it.
          onChange={() => {}}
          className="sr-only"
        />
      )}

      {open && itemCount > 0 && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={label}
          className="absolute z-10 mt-1 max-h-56 w-full overflow-auto rounded border border-admin-hairline bg-admin-surface shadow"
        >
          {selectable.map((option, index) => (
            <li
              key={option.id}
              role="option"
              aria-selected={false}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(option);
              }}
              className={`cursor-pointer px-2 py-1 text-sm ${
                index === highlight ? "bg-admin-raised" : ""
              }`}
            >
              {option.name}
            </li>
          ))}
          {showQuickAdd && (
            <li
              role="option"
              aria-selected={false}
              data-testid="combobox-quick-add"
              onMouseDown={(e) => {
                e.preventDefault();
                void quickAdd();
              }}
              className={`cursor-pointer px-2 py-1 text-sm text-admin-ink-muted ${
                highlight === selectable.length ? "bg-admin-raised" : ""
              }`}
            >
              {(() => {
                const previewName = uppercaseQuickAdd
                  ? forceCapitals(query.trim())
                  : query.trim();
                return labels?.quickAdd
                  ? labels.quickAdd(previewName)
                  : `+ Add "${previewName}"`;
              })()}
            </li>
          )}
        </ul>
      )}

      {error && (
        <p role="alert" className="mt-1 text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
