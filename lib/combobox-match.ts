import type { ComboboxOption } from "@/components/ui/Combobox";

export type EnterMatchDecision =
  | { action: "create" }
  | { action: "select"; option: ComboboxOption }
  | { action: "none" };

// What pressing Enter with no highlighted option should do, given the
// already-trimmed-and-lowercased query, the full set of fetched items (not
// pre-filtered to "selectable"), and the ids already selected (an empty set
// for a single-select Combobox). Shared by Combobox and MultiCombobox so
// this 0/1/many decision can't drift between them again — see
// tasks/lessons.md, 2026-12-07.
export function decideEnterMatch(
  filter: string,
  items: ComboboxOption[],
  selectedIds: ReadonlySet<string>,
): EnterMatchDecision {
  const matches = items.filter((o) => o.name.toLowerCase() === filter);
  if (matches.length === 0) return { action: "create" };
  if (matches.length === 1 && !selectedIds.has(matches[0].id)) {
    return { action: "select", option: matches[0] };
  }
  // More than one exact match (case-variant duplicates), or the single
  // match is already selected: do nothing, list stays open.
  return { action: "none" };
}
