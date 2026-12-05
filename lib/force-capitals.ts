// Locale-independent uppercase, applied in TypeScript only — never a DB-level
// UPPER()/trigger, so there's exactly one casing behaviour everywhere.
// `String.prototype.toUpperCase()` already applies the Unicode default case
// mapping (e.g. "ß" -> "SS"); digits/symbols are untouched because case
// mapping only ever affects letters.
export function forceCapitals(value: string): string {
  return value.toUpperCase();
}
