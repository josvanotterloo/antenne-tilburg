import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { t } from "@/lib/i18n/t";
import { ProductForm } from "@/components/admin/ProductForm";

export const dynamic = "force-dynamic";

// Reference options (label / genre / product type) are searched server-side by
// the comboboxes — the one exception is the default product type below,
// a fixed value rather than an admin-driven search.
export default async function NewProductPage() {
  const session = await auth();
  const locale = session!.user.locale;

  // Most releases added here are 12" — prefilling it saves picking it by
  // hand on every product. Falls back to unpicked if the reference row is
  // ever missing.
  const defaultProductType = await db.productType.findUnique({
    where: { name: '12"' },
    select: { id: true, name: true },
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{t("products.addButton", locale)}</h1>
      <ProductForm locale={locale} defaultProductType={defaultProductType} />
    </div>
  );
}
