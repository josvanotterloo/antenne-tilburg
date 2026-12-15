import { describe, it, expect } from "vitest";

import { decideEnterMatch } from "@/lib/combobox-match";

const ITEMS = [
  { id: "1", name: "Techno" },
  { id: "2", name: "House" },
];

describe("decideEnterMatch", () => {
  it("decides to create when no item's name matches the filter", () => {
    expect(decideEnterMatch("dub", ITEMS, new Set())).toEqual({
      action: "create",
    });
  });

  it("decides to select the one exact match (case-insensitive), when unselected", () => {
    expect(decideEnterMatch("techno", ITEMS, new Set())).toEqual({
      action: "select",
      option: { id: "1", name: "Techno" },
    });
  });

  it("decides to do nothing when the only exact match is already selected", () => {
    expect(decideEnterMatch("techno", ITEMS, new Set(["1"]))).toEqual({
      action: "none",
    });
  });

  it("decides to do nothing when more than one item exactly matches (case-variant duplicates), regardless of selection", () => {
    const duplicates = [
      { id: "1", name: "House" },
      { id: "2", name: "HOUSE" },
    ];
    expect(decideEnterMatch("house", duplicates, new Set())).toEqual({
      action: "none",
    });
    expect(decideEnterMatch("house", duplicates, new Set(["1"]))).toEqual({
      action: "none",
    });
  });

  it("finds the exact match even when it is not first in items — matching scans the whole array, not just the top of a ranked list", () => {
    const ranked = [
      { id: "1", name: "Housemasters" },
      { id: "2", name: "House" },
    ];
    expect(decideEnterMatch("house", ranked, new Set())).toEqual({
      action: "select",
      option: { id: "2", name: "House" },
    });
  });

  it("treats the filter as already normalized — matching is a plain equality check, not its own lowercasing of the filter", () => {
    // Only `name` is lowercased internally; a non-lowercased filter simply
    // won't match, same as any other wrong filter value would not.
    expect(decideEnterMatch("Techno", ITEMS, new Set())).toEqual({
      action: "create",
    });
  });
});
