import { describe, it, expect } from "vitest";
import fc from "fast-check";

import { forceCapitals } from "@/lib/force-capitals";

describe("forceCapitals", () => {
  it("uppercases lowercase letters", () => {
    expect(forceCapitals("jeff mills")).toBe("JEFF MILLS");
  });

  it("leaves digits and symbols unchanged", () => {
    expect(forceCapitals("cat-123/a&b")).toBe("CAT-123/A&B");
  });

  it("expands ß to SS (Unicode default uppercase mapping)", () => {
    expect(forceCapitals("straße")).toBe("STRASSE");
  });

  it("is idempotent", () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const once = forceCapitals(s);
        expect(forceCapitals(once)).toBe(once);
      }),
    );
  });

  it("leaves a string with no letters unchanged", () => {
    fc.assert(
      fc.property(
        fc
          .array(fc.constantFrom(..."0123456789 -_/&.,!?"))
          .map((chars) => chars.join("")),
        (s) => {
          expect(forceCapitals(s)).toBe(s);
        },
      ),
    );
  });
});
