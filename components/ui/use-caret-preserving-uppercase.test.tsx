import { useState } from "react";
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { useCaretPreservingUppercase } from "@/components/ui/use-caret-preserving-uppercase";

function TestInput() {
  const [value, setValue] = useState("");
  const { ref, onChange } = useCaretPreservingUppercase<HTMLInputElement>(value, setValue);
  return <input aria-label="test" ref={ref} value={value} onChange={onChange} />;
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

  it("corrects the DOM back to uppercase even when the transformed value equals the current state (React bail-out)", () => {
    render(<TestInput />);
    const input = screen.getByRole("textbox", { name: "test" }) as HTMLInputElement;

    fireEvent.change(input, { target: { value: "AB", selectionStart: 2, selectionEnd: 2 } });
    expect(input).toHaveValue("AB");

    // Simulates the native, uncontrolled edit that already happened before
    // React's onChange runs: the admin replaced the "B" with a lowercase
    // "b", so the raw DOM value momentarily reads "Ab" -- forceCapitals of
    // that is "AB" again, identical to the current React state, so React's
    // Object.is bail-out skips the re-render entirely. The DOM must still
    // be corrected back to uppercase independently of that re-render.
    fireEvent.change(input, { target: { value: "Ab", selectionStart: 2, selectionEnd: 2 } });

    expect(input).toHaveValue("AB");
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
