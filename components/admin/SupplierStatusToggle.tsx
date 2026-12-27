"use client";

import { useRouter } from "next/navigation";
import type { AdminLocale } from "@prisma/client";

import { apiSend } from "@/lib/api-client";
import { useAsyncAction } from "@/lib/use-async-action";
import { t } from "@/lib/i18n/t";

export interface SupplierStatusValues {
  id: string;
  name: string;
  active: boolean;
}

// The Suppliers list's status column: shows Actief/Niet actief and flips it
// on click (re-sends the supplier via PATCH, including `name` — required by
// parseSupplierInput on every request). No confirm dialog, same as
// NoticeActions' toggle — a failed flip surfaces a visible inline error
// instead of silently doing nothing. See
// docs/features/supplier-active-status.md.
export function SupplierStatusToggle({
  supplier,
  locale,
}: {
  supplier: SupplierStatusValues;
  locale: AdminLocale;
}) {
  const router = useRouter();
  const { pending, error, run } = useAsyncAction();

  function toggle() {
    run(async () => {
      await apiSend(`/api/admin/suppliers/${supplier.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: supplier.name, active: !supplier.active }),
      });
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={toggle}
        disabled={pending}
        aria-pressed={supplier.active}
        className={`whitespace-nowrap rounded border px-2 py-0.5 text-xs disabled:opacity-50 ${
          supplier.active
            ? "border-signal bg-signal/10 text-signal"
            : "border-admin-hairline text-admin-ink-muted"
        }`}
      >
        {supplier.active ? t("suppliers.active", locale) : t("suppliers.inactive", locale)}
      </button>
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
