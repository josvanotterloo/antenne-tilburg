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
    const transformed = forceCapitals(el.value);
    // selectionStart is measured against the pre-transform string; clamped
    // to the transformed string's length so a length-changing mapping
    // (e.g. "ß" -> "SS") can never produce an out-of-range caret position.
    pendingCaret.current = Math.min(el.selectionStart ?? transformed.length, transformed.length);
    onChange(transformed);
  }

  return { ref, onChange: handleChange };
}
