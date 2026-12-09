# Product form: two-column layout

The add/edit product form was a single ~10-field column that required
scrolling. It is now a responsive two-column grid (`max-w-3xl`,
`md:grid-cols-2`), per DESIGN.md §7 admin theme — same field styling,
tokens and control vocabulary as before; layout only.

## Column map (desktop)

Reordered 2026-12-09 — DOM order and Tab order are the same sequence:

| Left | Right |
|---|---|
| Supplier | Label |
| Catalog number | — |
| Artist (Various Artists unchecked) / Various Artists toggle (checked) | Various Artists toggle (unchecked) / — |
| Contents, Various Artists checked (spans both) | |
| Title | Product type |
| Genre | Condition |
| Price (€) | Quantity in stock (+ Sell one on edit) |

The Various Artists toggle and its paired field (Artist combobox, or
Contents when checked) are forced to start a fresh row
(`md:col-start-1`) so they stay visually paired at this position —
Catalog number ends up alone in its row as a result. Description was
removed from the form entirely (not just reordered) — see
`lib/product-input.ts` and `tasks/lessons.md`'s 2026-12-09 entry; the
database column and existing products' values are untouched.

On mobile (below `md`) the grid collapses to a single column in the same
reading order. Error message and Save/Cancel span both columns.

This table has not been kept fully in sync with every field added since
it was written (Supplier, Various Artists/Contents were already missing
before this reorder) — it now reflects field *order*, not necessarily
every field's exact behavior; the component itself is the source of
truth for that.

Not included: a Cover image slot was requested in the layout spec, but
products have no cover-image UI or API support (the `coverImage` column
exists in the schema, unwired) — adding it would be a logic change, out of
scope for this layout-only task. See the session log.

## Accessibility fix that rode along

The `Field` wrapper renders a `<span>`, not a `<label>`, so the plain inputs
(Artist, Title, Catalog number, Price, Description, Quantity) had no
accessible names. They now carry `aria-label`s matching their visible labels.
Follow-up worth doing: proper `htmlFor`/`id` association in `Field`.

## Tests (`components/admin/ProductForm.test.tsx`, new)

- Every field renders, queried by role + accessible name.
- Sell one appears only in edit mode.
- Submit round-trip: PATCH to `/api/admin/products/:id` with the form's
  values, then navigation back to `/admin/catalog`.
- No layout/CSS assertions, per the testing philosophy.
