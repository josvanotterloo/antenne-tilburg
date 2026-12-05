import { useState } from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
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
});
