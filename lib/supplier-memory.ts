import type { ComboboxOption } from "@/components/ui/Combobox";

// Per-browser preference, not per-account — deliberately localStorage, not a
// DB field. Read on mount rather than during render (see ProductForm.tsx)
// so server/client markup match on first paint, same as AutoPrintToggle.
export const REMEMBERED_SUPPLIER_STORAGE_KEY = "antenne-tilburg:remembered-supplier";

// The stored value is untrusted input (another tab, a stale shape from a
// prior version of this feature, manual tampering) — parsed defensively and
// validated field-by-field rather than trusted as ComboboxOption outright.
export function readRememberedSupplier(): ComboboxOption | null {
  try {
    const raw = localStorage.getItem(REMEMBERED_SUPPLIER_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      "id" in parsed &&
      "name" in parsed &&
      typeof (parsed as { id: unknown }).id === "string" &&
      (parsed as { id: string }).id.length > 0 &&
      typeof (parsed as { name: unknown }).name === "string"
    ) {
      return { id: (parsed as { id: string }).id, name: (parsed as { name: string }).name };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeRememberedSupplier(supplier: ComboboxOption | null): void {
  try {
    if (supplier) {
      localStorage.setItem(REMEMBERED_SUPPLIER_STORAGE_KEY, JSON.stringify(supplier));
    } else {
      localStorage.removeItem(REMEMBERED_SUPPLIER_STORAGE_KEY);
    }
  } catch {
    // Private mode, quota, disabled storage — nothing remembered, no
    // user-visible error either way.
  }
}
