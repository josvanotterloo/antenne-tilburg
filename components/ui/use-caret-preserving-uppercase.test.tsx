import { useState } from "react";
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { useCaretPreservingUppercase } from "@/components/ui/use-caret-preserving-uppercase";

function TestInput() {
  const [value, setValue] = useState("");
  const { onChange } = useCaretPreservingUppercase<HTMLInputElement>(setValue);
  return <input aria-label="test" value={value} onChange={onChange} />;
}

describe("useCaretPreservingUppercase", () => {
  it("uppercases the typed value", async () => {
    const user = userEvent.setup();
    render(<TestInput />);
    const input = screen.getByRole("textbox", { name: "test" });

    await user.type(input, "zr-001");

    expect(input).toHaveValue("ZR-001");
  });

  it("keeps the caret where the character was inserted, not at the end", async () => {
    const user = userEvent.setup();
    render(<TestInput />);
    const input = screen.getByRole("textbox", { name: "test" }) as HTMLInputElement;

    await user.type(input, "zr001");
    // Move the caret into the middle of the (now uppercase) string, then
    // insert a character there.
    input.setSelectionRange(2, 2);
    await user.type(input, "-", { skipClick: true });

    expect(input).toHaveValue("ZR-001");
    expect(input.selectionStart).toBe(3);
    expect(input.selectionEnd).toBe(3);
  });

  it("corrects the DOM back to uppercase, caret included, even when the transformed value equals the current state (React bail-out)", () => {
    render(<TestInput />);
    const input = screen.getByRole("textbox", { name: "test" }) as HTMLInputElement;

    fireEvent.change(input, { target: { value: "ABCDEF", selectionStart: 4, selectionEnd: 4 } });
    expect(input).toHaveValue("ABCDEF");

    // Simulates the native, uncontrolled edit that already happened before
    // React's onChange runs: the admin retyped the 4th character ("D") as
    // lowercase "d" in place, caret landing right after it -- forceCapitals
    // of the result is "ABCDEF" again, identical to the current React
    // state, so React's Object.is bail-out skips the re-render (and the
    // layout effect that would otherwise restore the caret) entirely. Both
    // the content and the caret must still be corrected independently of
    // that re-render -- a content-only fix that writes el.value directly
    // still resets the caret to the end as a side effect, since the DOM
    // string genuinely changed ("ABCdEF" -> "ABCDEF") even though the
    // state didn't.
    fireEvent.change(input, { target: { value: "ABCdEF", selectionStart: 4, selectionEnd: 4 } });

    expect(input).toHaveValue("ABCDEF");
    expect(input.selectionStart).toBe(4);
  });

  it("places the caret correctly, not just in-range, when a length-changing mapping (ß -> SS) precedes it", async () => {
    render(<TestInput />);
    const input = screen.getByRole("textbox", { name: "test" }) as HTMLInputElement;

    // Simulates a single native edit introducing "straße" + a trailing "x"
    // all at once (e.g. a paste) -- the only way a raw "ß" can appear in
    // el.value during handleChange, since the controlled state itself is
    // always already-transformed between renders. selectionStart/End are
    // set through fireEvent's own target assignment, not a separate direct
    // `.value =` first -- React's value-tracker treats a prior direct
    // assignment as "no change happened" and swallows the event.
    fireEvent.change(input, {
      target: { value: "straßex", selectionStart: 7, selectionEnd: 7 },
    });

    expect(input).toHaveValue("STRASSEX");
    // The caret belongs at the very end (right after the typed "x"), not
    // one position short of it -- a naive clamp against the transformed
    // length stays in-range but lands in the wrong place once "ß" expands
    // to two characters ahead of the caret.
    expect(input.selectionStart).toBe(8);
  });
});
