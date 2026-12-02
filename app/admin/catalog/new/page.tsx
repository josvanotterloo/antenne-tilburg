import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { t } from "@/lib/i18n/t";
import { ProductForm } from "@/components/admin/ProductForm";

export const dynamic = "force-dynamic";

// Most releases added here are this format — prefilling it saves picking it
// by hand on every product. Matches the fixed name PRODUCT_TYPES seeds
// (prisma/seed.ts) — same fixed-name-lookup convention as
// resolveVariousArtists's "Various Artists" artist.
const DEFAULT_PRODUCT_TYPE_NAME = '12"';

// Reference options (label / genre / product type) are searched server-side by
// the comboboxes — the one exception is the default product type below,
// a fixed value rather than an admin-driven search.
export default async function NewProductPage() {
  const session = await auth();
  const locale = session!.user.locale;

  // Falls back to unpicked if the reference row is ever missing.
  const defaultProductType = await db.productType.findUnique({
    where: { name: DEFAULT_PRODUCT_TYPE_NAME },
    select: { id: true, name: true },
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{t("products.addButton", locale)}</h1>
      <ProductForm locale={locale} defaultProductType={defaultProductType} />
    </div>
  );
}
