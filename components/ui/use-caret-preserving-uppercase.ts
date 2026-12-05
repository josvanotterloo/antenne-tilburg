import { useLayoutEffect, useRef, type ChangeEvent, type RefObject } from "react";

import { forceCapitals } from "@/lib/force-capitals";

// A controlled input that rewrites its own value (forceCapitals on every
// keystroke) moves the caret to the end of the string by default — React
// re-renders with the new value, and the browser resets the caret when a
// value changes without an explicit selection. This hook captures the
// caret position before the rewrite and restores it after the re-render.
//
// Not in lib/: a DOM-ref/caret-restoration hook is mostly unmeaningful to
// mutation-test (Stryker would mostly produce equivalent mutants on ref
// timing), so this stays out of Stryker's lib/**/*.ts glob rather than
// dragging the mutation-score gate down with noise.
export function useCaretPreservingUppercase<T extends HTMLInputElement | HTMLTextAreaElement>(
  value: string,
  onChange: (next: string) => void,
): { ref: RefObject<T | null>; onChange: (event: ChangeEvent<T>) => void } {
  const ref = useRef<T>(null);
  const pendingCaret = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (pendingCaret.current !== null && ref.current) {
      ref.current.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  }, [value]);

  function handleChange(event: ChangeEvent<T>) {
    const el = event.target;
    const rawValue = el.value;
    const rawCaret = el.selectionStart ?? rawValue.length;
    const transformed = forceCapitals(rawValue);
    // Transform only the text before the caret and measure its length,
    // rather than clamping the pre-transform index against the transformed
    // string's length — a clamp only prevents landing out of range, it
    // doesn't correct for a length-changing mapping ("ß" -> "SS") shifting
    // everything after it: clamping alone can stay in range while still
    // landing one position short.
    pendingCaret.current = forceCapitals(rawValue.slice(0, rawCaret)).length;
    // React bails out of re-rendering when the new state is Object.is-equal
    // to the current state (e.g. replacing an already-uppercase character
    // with its own lowercase form transforms back to the same string) — so
    // the <input value={...}> prop is never re-applied for this update.
    // Writing the DOM directly keeps it correct independently of whether
    // React's own re-render does the same.
    el.value = transformed;
    onChange(transformed);
  }

  return { ref, onChange: handleChange };
}
