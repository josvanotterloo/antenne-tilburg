import { redirect } from "next/navigation";

// The admin landing point is the new-product form — adding a product is
// almost always the first thing an admin does after signing in.
export default function AdminIndexPage() {
  redirect("/admin/catalog/new");
}
