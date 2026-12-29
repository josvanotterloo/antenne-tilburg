import Link from "next/link";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { t, tCount } from "@/lib/i18n/t";
import { DeleteButton } from "@/components/admin/DeleteButton";
import { RowActionSlots } from "@/components/admin/RowActionSlots";
import { SupplierStatusToggle } from "@/components/admin/SupplierStatusToggle";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) =>
  (Array.isArray(v) ? v[0] : v) ?? undefined;

// "Active only" defaults to ON, same convention as the catalog's "in stock
// only" filter (app/admin/catalog/page.tsx) — active is only written into
// the querystring when explicitly turned off, keeping the (now-default)
// URL clean.
function adminHref(q: string | undefined, active: boolean): string {
  const sp = new URLSearchParams();
  if (q) sp.set("q", q);
  if (!active) sp.set("active", "false");
  const qs = sp.toString();
  return qs ? `/admin/catalog/suppliers?${qs}` : "/admin/catalog/suppliers";
}

export default async function AdminSuppliersPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const session = await auth();
  const locale = session!.user.locale;
  const sp = await searchParams;
  const q = one(sp.q);
  const active = one(sp.active) !== "false";

  const [suppliers, totalEver] = await Promise.all([
    db.supplier.findMany({
      where: {
        ...(q ? { name: { contains: q, mode: "insensitive" } } : undefined),
        ...(active ? { active: true } : undefined),
      },
      orderBy: { name: "asc" },
    }),
    db.supplier.count(),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("suppliers.title", locale)}</h1>
          <p className="text-sm text-admin-ink-muted">
            {suppliers.length}{" "}
            {tCount(
              suppliers.length,
              "suppliers.countSingular",
              "suppliers.countPlural",
              locale,
            )}
          </p>
        </div>
        <Link
          href="/admin/catalog/suppliers/new"
          className="rounded bg-admin-ink transition-colors duration-150 ease-out hover:bg-signal px-3 py-2 text-sm font-medium text-admin-bg"
        >
          {t("suppliers.newButton", locale)}
        </Link>
      </div>

      <form method="get" action="/admin/catalog/suppliers" className="flex gap-2">
        <input
          type="search"
          name="q"
          defaultValue={q ?? ""}
          placeholder={t("suppliers.searchPlaceholder", locale)}
          className="w-full max-w-sm rounded border border-admin-hairline px-3 py-2 text-sm"
        />
        <button
          type="submit"
          className="rounded border border-admin-hairline px-3 py-2 text-sm"
        >
          {t("suppliers.searchButton", locale)}
        </button>
        {q && (
          <Link
            href={adminHref(undefined, active)}
            className="rounded px-3 py-2 text-sm text-admin-ink-muted underline"
          >
            {t("suppliers.clear", locale)}
          </Link>
        )}
        <Link
          href={adminHref(q, !active)}
          aria-pressed={active}
          className={`rounded border px-3 py-2 text-sm ${
            active
              ? "border-signal bg-signal/10 text-signal"
              : "border-admin-hairline text-admin-ink-muted"
          }`}
        >
          {t("suppliers.activeOnly", locale)}
        </Link>
      </form>

      {suppliers.length === 0 ? (
        <p className="rounded border border-dashed border-admin-hairline p-8 text-center text-admin-ink-muted">
          {totalEver === 0 ? t("suppliers.empty", locale) : t("suppliers.emptySearch", locale)}
        </p>
      ) : (
        <div className="overflow-x-auto rounded border border-admin-hairline bg-admin-surface">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-admin-hairline bg-admin-bg text-admin-ink-muted">
              <tr>
                <th className="px-3 py-2 font-medium">{t("suppliers.name", locale)}</th>
                <th className="px-3 py-2 font-medium">{t("suppliers.status", locale)}</th>
                <th className="px-3 py-2 text-right font-medium">{t("common.actions", locale)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-admin-hairline">
              {suppliers.map((supplier) => (
                <tr key={supplier.id}>
                  <td className="px-3 py-2">
                    <Link href={`/admin/catalog/suppliers/${supplier.id}/edit`} className="hover:underline">
                      {supplier.name}
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    <SupplierStatusToggle supplier={supplier} locale={locale} />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <RowActionSlots
                      edit={
                        <Link
                          href={`/admin/catalog/suppliers/${supplier.id}/edit`}
                          className="whitespace-normal text-admin-ink hover:underline sm:whitespace-nowrap"
                        >
                          {t("common.edit", locale)}
                        </Link>
                      }
                      trailing={
                        <DeleteButton
                          endpoint={`/api/admin/suppliers/${supplier.id}`}
                          label={t("common.delete", locale)}
                          confirmLabel={t("common.confirm", locale)}
                          cancelLabel={t("common.cancel", locale)}
                        />
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
