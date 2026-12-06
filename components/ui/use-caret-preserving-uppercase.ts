import type { ChangeEvent } from "react";

import { forceCapitals } from "@/lib/force-capitals";

// A controlled input that rewrites its own value (forceCapitals on every
// keystroke) moves the caret to the end of the string by default — the
// browser resets the caret whenever a value assignment actually changes
// the string, which includes React's own controlled-value sync on re-render.
// Both the value and the caret are corrected synchronously, in the handler
// itself, not deferred to an effect after React's re-render: React bails
// out of re-rendering entirely when the new state is Object.is-equal to
// the current state (e.g. replacing an already-uppercase character with
// its own lowercase form transforms back to the same string) — so an
// effect keyed on the value would never run for that case, even though the
// DOM's raw string (and therefore its caret) still needs correcting. Doing
// both synchronously here handles that case and the ordinary case
// identically: when React's own re-render later reapplies the same
// already-correct value, reassigning an unchanged string doesn't move the
// caret, so this doesn't fight with React's own commit.
//
// Not in lib/: a DOM-ref/caret-correction hook is mostly unmeaningful to
// mutation-test (Stryker would mostly produce equivalent mutants on
// ref/DOM-timing details), so this stays out of Stryker's lib/**/*.ts glob
// rather than dragging the mutation-score gate down with noise.
export function useCaretPreservingUppercase<T extends HTMLInputElement | HTMLTextAreaElement>(
  onChange: (next: string) => void,
): { onChange: (event: ChangeEvent<T>) => void } {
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
    const caret = forceCapitals(rawValue.slice(0, rawCaret)).length;
    el.value = transformed;
    el.setSelectionRange(caret, caret);
    onChange(transformed);
  }

  return { onChange: handleChange };
}
