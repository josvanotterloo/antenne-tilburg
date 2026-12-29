// Shared row-actions layout for admin lists: an edit control and a trailing
// control (delete, or a longer "in use by N" alternative) that must sit at
// the same x position on every row, including rows whose trailing content is
// much wider than others. Fixed-length tracks — not max-content — are what
// makes that true: a fixed length doesn't depend on any one row's content,
// so it's identical row to row and page to page wherever this is used.
// Below `sm:` there isn't room for both fixed tracks next to a name, so the
// trailing track becomes flexible and wraps instead; callers whose trailing
// content hardcodes `whitespace-nowrap` should relax it to
// `whitespace-normal sm:whitespace-nowrap` so it can wrap there instead of
// overflowing.
//
// No `w-full` here deliberately: a caller places this next to a
// flex-growing name span (ReferenceSection's `<li>`), and `width: 100%`
// on a flex item becomes its flex-basis — it would then compete with the
// name for space instead of sizing to its own fixed columns, squeezing the
// name down to near nothing. Left at its default (shrink-to-fit) width, it
// sizes to exactly its own tracks next to a flex sibling, and still fills
// its container's width the ordinary block-layout way inside a non-flex
// parent such as a `<td>`.
export function RowActionSlots({
  edit,
  trailing,
}: {
  edit: React.ReactNode;
  trailing: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[5rem_1fr] items-center gap-x-4 sm:grid-cols-[5rem_18rem]">
      <div className="flex justify-center">{edit}</div>
      <div className="flex justify-start">{trailing}</div>
    </div>
  );
}
