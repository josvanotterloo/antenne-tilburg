"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { AdminLocale } from "@prisma/client";

import { apiSend } from "@/lib/api-client";
import { useAsyncAction } from "@/lib/use-async-action";
import { readRememberedSupplier, writeRememberedSupplier } from "@/lib/supplier-memory";
import { DANGLING_SUPPLIER_REFERENCE_ERROR } from "@/lib/product-errors";
import { t } from "@/lib/i18n/t";
import { conditionLabel } from "@/lib/i18n/enum-labels";
import { Combobox, type ComboboxOption } from "@/components/ui/Combobox";
import { MultiCombobox } from "@/components/ui/MultiCombobox";
import { useCaretPreservingUppercase } from "@/components/ui/use-caret-preserving-uppercase";
import { Field } from "@/components/admin/Field";
import { AdjustStockForm } from "@/components/admin/AdjustStockForm";

export interface ProductFormValues {
  id: string;
  // Ordered — position in this array is the display/sort order (see
  // lib/catalog.ts's joinArtistNames and Product.primaryArtistName).
  artists: ComboboxOption[];
  title: string;
  catalogNumber: string | null;
  // Selected reference options carry the name so the combobox can display it —
  // options are searched server-side, there is no preloaded list to look it up in.
  label: ComboboxOption;
  // Ordered — position in this array is the sort order (see
  // lib/catalog.ts's joinGenreNames and dymo-label.ts's primary-genre pick).
  genres: ComboboxOption[];
  productType: ComboboxOption;
  supplier: ComboboxOption | null;
  condition: "NEW" | "SECONDHAND";
  price: string;
  quantity: number;
  isVariousArtists: boolean;
  contents: string | null;
}

interface ProductFormProps {
  product?: ProductFormValues;
  locale: AdminLocale;
  // Create mode only — prefills (and resets back to) this product type
  // after each save, so "12"" doesn't have to be picked by hand every time.
  // Ignored when editing an existing product.
  defaultProductType?: ComboboxOption | null;
}

// Confirmation shown above the form after a create-mode save — the admin
// stays on this page (see NewProductPage), so this is the only feedback
// that the save actually happened.
interface JustAdded {
  id: string;
  artist: string;
  title: string;
}

// id of the Artists field (set on MultiCombobox below) — shared with the
// post-save focus call so the two can't drift apart under a rename.
const ARTISTS_FIELD_ID = "artists";
// Lists active suppliers only for new choices (docs/features/supplier-active-status.md).
// A module-level constant, not an inline literal, so its reference stays
// stable across renders — see Combobox.tsx's extraParamsKey comment.
const SUPPLIER_EXTRA_PARAMS = { activeOnly: "1" };

// A brand-new, untouched create form's field values. Single source of truth
// for both the form's initial state and what a create-mode save resets back
// to — the two used to list the same 13 defaults independently, risking a
// field added to one being forgotten in the other.
function createDefaults(defaultProductType: ComboboxOption | null | undefined) {
  return {
    artists: [] as ComboboxOption[],
    title: "",
    catalogNumber: "",
    label: null as ComboboxOption | null,
    genres: [] as ComboboxOption[],
    productType: defaultProductType ?? null,
    supplier: null as ComboboxOption | null,
    condition: "NEW" as const,
    price: "",
    // Default 1 on create (spec-admin-stock-artist.md A1) — a brand-new
    // product should be visible by default; 0 is an explicit, adjustable
    // choice for "coming soon".
    quantity: 1,
    isVariousArtists: false,
    contents: "",
  };
}

export function ProductForm({ product, locale, defaultProductType }: ProductFormProps) {
  const router = useRouter();
  const defaults = createDefaults(defaultProductType);

  const [artists, setArtists] = useState<ComboboxOption[]>(
    product?.artists ?? defaults.artists,
  );
  const [title, setTitle] = useState(product?.title ?? defaults.title);
  const [catalogNumber, setCatalogNumber] = useState(
    product?.catalogNumber ?? defaults.catalogNumber,
  );
  // Forced to capitals as you type (DJ DMDN requirement) — see
  // use-caret-preserving-uppercase.ts.
  const { onChange: handleCatalogNumberChange } =
    useCaretPreservingUppercase<HTMLInputElement>(setCatalogNumber);
  const [label, setLabel] = useState<ComboboxOption | null>(
    product?.label ?? defaults.label,
  );
  const [genres, setGenres] = useState<ComboboxOption[]>(
    product?.genres ?? defaults.genres,
  );
  const [productType, setProductType] = useState<ComboboxOption | null>(
    product?.productType ?? defaults.productType,
  );
  const [supplier, setSupplier] = useState<ComboboxOption | null>(
    product?.supplier ?? defaults.supplier,
  );
  const [condition, setCondition] = useState<"NEW" | "SECONDHAND">(
    product?.condition ?? defaults.condition,
  );
  const [price, setPrice] = useState(product?.price ?? defaults.price);
  const [quantity, setQuantity] = useState(product?.quantity ?? defaults.quantity);
  const [isVariousArtists, setIsVariousArtists] = useState(
    product?.isVariousArtists ?? defaults.isVariousArtists,
  );
  const [contents, setContents] = useState(product?.contents ?? defaults.contents);
  // Forced to capitals as you type (DJ DMDN requirement) — see
  // use-caret-preserving-uppercase.ts.
  const { onChange: handleContentsChange } =
    useCaretPreservingUppercase<HTMLTextAreaElement>(setContents);
  const [justAdded, setJustAdded] = useState<JustAdded | null>(null);
  // Shown next to the Supplier field after a dangling remembered supplier is
  // cleared (see handleSubmit). Cleared as soon as a supplier is picked or
  // after a successful save — kept separate from the generic error banner,
  // since the admin never chose that supplier themselves.
  const [supplierNotice, setSupplierNotice] = useState(false);

  // Always mirrors the current `supplier` state, read inside handleSubmit's
  // async catch — a plain closure over `supplier` there would see the value
  // from when the submit started, not whatever the admin may have picked in
  // the meantime while the request was still pending.
  const supplierRef = useRef(supplier);
  useEffect(() => {
    supplierRef.current = supplier;
  }, [supplier]);

  // Returns the create form to the same state a fresh mount starts in, so
  // the admin can add the next product without re-picking the common
  // defaults. Only ever called in create mode.
  function resetToDefaults() {
    setArtists(defaults.artists);
    setTitle(defaults.title);
    setCatalogNumber(defaults.catalogNumber);
    setLabel(defaults.label);
    setGenres(defaults.genres);
    setProductType(defaults.productType);
    // Re-reads the remembered supplier instead of defaults.supplier (always
    // null) — otherwise every reset after a save would blank the field
    // again, defeating the point of remembering it. Returns null itself
    // when nothing's remembered, so this already covers the "nothing to
    // restore" case with no further fallback needed.
    setSupplier(readRememberedSupplier());
    setCondition(defaults.condition);
    setPrice(defaults.price);
    setQuantity(defaults.quantity);
    setIsVariousArtists(defaults.isVariousArtists);
    setContents(defaults.contents);
  }

  // Runs after the reset above has committed, so the field actually exists
  // (not hidden behind the Various Artists checkbox) and can take focus.
  useEffect(() => {
    if (justAdded) {
      document.getElementById(ARTISTS_FIELD_ID)?.focus();
    }
  }, [justAdded]);

  // Create mode only — pre-fills the last-used supplier from this browser's
  // localStorage (see lib/supplier-memory.ts). Read in an effect, not during
  // render, so server and client render the same HTML on first paint (no
  // hydration mismatch). The label onChange's existing `!supplier` guard
  // already keeps a label's own default-supplier prefill from overwriting
  // this once it's set.
  useEffect(() => {
    if (product) return;
    const remembered = readRememberedSupplier();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (remembered) setSupplier(remembered);
  }, [product]);

  // Independent actions: saving the product and each quick stock op track
  // their own pending/error so none disables another's button.
  const submit = useAsyncAction();
  const sell = useAsyncAction();
  const plusOne = useAsyncAction();
  const submitting = submit.pending;
  const selling = sell.pending;
  const addingOne = plusOne.pending;
  const error = submit.error ?? sell.error ?? plusOne.error;

  // Quick "sold one" on the edit page. Syncs the quantity input from the route's
  // authoritative result so a later Save can't overwrite the decrement.
  function handleSellOne() {
    if (!product) return;
    sell.run(async () => {
      const updated = await apiSend<{ quantity: number }>(
        `/api/admin/products/${product.id}/sell-one`,
        { method: "POST" },
      );
      setQuantity(updated.quantity);
    });
  }

  // Mirrors handleSellOne — same single-unit, no-reason stock op, just +1
  // instead of -1 (spec-admin-stock-artist.md A3).
  function handlePlusOne() {
    if (!product) return;
    plusOne.run(async () => {
      const updated = await apiSend<{ quantity: number }>(
        `/api/admin/products/${product.id}/plus-one`,
        { method: "POST" },
      );
      setQuantity(updated.quantity);
    });
  }

  // Unchecking clears contents and empties the artist selection — the admin
  // must re-pick real artist(s) before saving (MultiCombobox's own
  // `required` hidden input already blocks submit until they do).
  function handleVariousArtistsToggle(checked: boolean) {
    setIsVariousArtists(checked);
    if (!checked) {
      setContents("");
      setArtists([]);
    }
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    submit.run(async () => {
      // Clears a banner left over from an earlier, unrelated action before
      // showing this attempt's own outcome — otherwise a stale success
      // confirmation can sit next to a fresh error.
      setJustAdded(null);

      const body = {
        artistIds: artists.map((a) => a.id),
        title,
        catalogNumber,
        labelId: label?.id ?? null,
        genreIds: genres.map((g) => g.id),
        productTypeId: productType?.id ?? null,
        supplierId: supplier?.id ?? null,
        condition,
        price,
        isVariousArtists,
        contents,
        ...(product ? {} : { quantity }),
      };

      if (product) {
        await apiSend(`/api/admin/products/${product.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        router.push("/admin/catalog");
        router.refresh();
        return;
      }

      const created = await apiSend<{ id: string }>("/api/admin/products", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }).catch((err) => {
        // DANGLING_SUPPLIER_REFERENCE_ERROR is specific to supplierId (see
        // the route's own pre-check) — unlike the shared label/product-type
        // message, it can never actually mean something else, so no
        // guessing is needed here. Only acts when the *remembered* supplier
        // is the one that failed; a manually picked supplier that happens
        // to be dangling still gets the normal error path below.
        if (
          !supplier ||
          !(err instanceof Error) ||
          err.message !== DANGLING_SUPPLIER_REFERENCE_ERROR
        ) {
          throw err;
        }
        if (readRememberedSupplier()?.id !== supplier.id) throw err;

        // Confirmed dangling — purge it regardless of what's currently
        // selected; there's no reason to keep recommending a known-bad id.
        writeRememberedSupplier(null);

        // Only touch the live field if it still shows the exact supplier
        // that was actually submitted — if the admin already picked a
        // different one while the request was in flight, leave their newer
        // choice alone instead of clobbering it with a result for a
        // selection they've since moved on from.
        if (supplierRef.current?.id !== supplier.id) throw err;

        setSupplier(null);
        setSupplierNotice(true);
        return null;
      });
      if (created === null) return;
      // Only remembered when one was actually picked — saving with none
      // selected leaves a previously remembered value untouched.
      if (supplier) writeRememberedSupplier(supplier);
      setSupplierNotice(false);
      const artistDisplay = isVariousArtists
        ? t("productForm.variousArtists", locale)
        : artists.map((a) => a.name).join(" / ");
      setJustAdded({ id: created.id, artist: artistDisplay, title });
      resetToDefaults();
    });
  }

  // Localized field labels, reused both for each <Field>'s visible text and
  // for the Combobox/MultiCombobox's own label (drives its aria-label).
  const artistsLabel = t("productForm.artists", locale);
  const labelFieldLabel = t("productForm.label", locale);
  const genresLabel = t("productForm.genres", locale);
  const productTypeLabel = t("productForm.productType", locale);
  const supplierFieldLabel = t("suppliers.supplierLabel", locale);

  // Shared across every Combobox/MultiCombobox on this form — same wording
  // pattern regardless of entity.
  const comboboxSearchError = t("combobox.searchError", locale);
  const comboboxQuickAdd = (query: string) =>
    locale === "EN" ? `+ Add "${query}"` : `+ "${query}" toevoegen`;
  const comboboxSelectPlaceholder = (fieldLabel: string) =>
    `${t("combobox.select", locale)} ${fieldLabel.toLowerCase()}`;
  const multiComboboxLabels = {
    searchError: comboboxSearchError,
    quickAdd: comboboxQuickAdd,
    moveUp: (name: string) =>
      `${t("combobox.moveUp", locale)} ${name} ${t("combobox.directionUp", locale)}`,
    moveDown: (name: string) =>
      `${t("combobox.moveUp", locale)} ${name} ${t("combobox.directionDown", locale)}`,
    remove: (name: string) => `${t("common.remove", locale)} ${name}`,
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="grid max-w-3xl grid-cols-1 gap-4 md:grid-cols-2"
    >
      <Field label={supplierFieldLabel} htmlFor="supplier">
        <Combobox
          id="supplier"
          label={supplierFieldLabel}
          endpoint="/api/admin/suppliers"
          extraParams={SUPPLIER_EXTRA_PARAMS}
          value={supplier}
          onChange={(option) => {
            setSupplier(option);
            setSupplierNotice(false);
          }}
          allowCreate={false}
          labels={{
            searchError: comboboxSearchError,
            quickAdd: comboboxQuickAdd,
            placeholder: comboboxSelectPlaceholder(supplierFieldLabel),
          }}
        />
        {supplierNotice && (
          <p role="status" className="text-xs text-admin-ink-muted">
            {t("productForm.rememberedSupplierUnavailable", locale)}
          </p>
        )}
      </Field>

      <Field label={labelFieldLabel} htmlFor="label">
        <Combobox
          id="label"
          label={labelFieldLabel}
          endpoint="/api/admin/labels"
          value={label}
          labels={{
            searchError: comboboxSearchError,
            quickAdd: comboboxQuickAdd,
            placeholder: comboboxSelectPlaceholder(labelFieldLabel),
          }}
          onChange={(option) => {
            setLabel(option);
            // Opportunistic prefill: only on create, and only if the admin
            // hasn't already picked a supplier — never overwrite a manual pick.
            if (!product && !supplier) {
              const withSupplier = option as ComboboxOption & {
                supplierId?: string | null;
                supplierName?: string | null;
              };
              if (withSupplier.supplierId) {
                setSupplier({
                  id: withSupplier.supplierId,
                  name: withSupplier.supplierName ?? "",
                });
              }
            }
          }}
          required
        />
      </Field>

      <Field label={t("productForm.catalogNumber", locale)} htmlFor="catalog-number">
        <input
          id="catalog-number"
          value={catalogNumber}
          onChange={handleCatalogNumberChange}
          className="w-full rounded border border-admin-hairline px-2 py-1 text-sm"
        />
      </Field>

      {/* Various Artists: the toggle and its paired field (Artists when
          unchecked, Contents when checked) are kept visually together by
          forcing whichever renders first in DOM for the current state to
          start a fresh grid row (md:col-start-1) — same technique already
          used for Contents' own md:col-span-2 below. */}
      {!isVariousArtists && (
        <Field label={artistsLabel} htmlFor={ARTISTS_FIELD_ID} className="md:col-start-1">
          <MultiCombobox
            id={ARTISTS_FIELD_ID}
            label={artistsLabel}
            endpoint="/api/admin/artists"
            selected={artists}
            onChange={setArtists}
            required
            uppercaseQuickAdd
            labels={{
              ...multiComboboxLabels,
              placeholder: t("productForm.artistsPlaceholder", locale),
            }}
          />
        </Field>
      )}

      <Field
        label={t("productForm.variousArtists", locale)}
        htmlFor="various-artists"
        className={isVariousArtists ? "md:col-start-1" : undefined}
      >
        <input
          id="various-artists"
          type="checkbox"
          checked={isVariousArtists}
          onChange={(e) => handleVariousArtistsToggle(e.target.checked)}
        />
      </Field>

      {isVariousArtists && (
        <Field
          label={t("productForm.artistsOnRelease", locale)}
          htmlFor="contents"
          className="md:col-span-2"
        >
          <textarea
            id="contents"
            value={contents}
            onChange={handleContentsChange}
            placeholder="Surgeon, Regis, Author, The Envoy"
            rows={2}
            className="w-full rounded border border-admin-hairline px-2 py-1 text-sm"
          />
        </Field>
      )}

      <Field label={t("productForm.title", locale)} htmlFor="product-title">
        <input
          id="product-title"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-full rounded border border-admin-hairline px-2 py-1 text-sm"
        />
      </Field>

      <Field label={productTypeLabel} htmlFor="product-type">
        <Combobox
          id="product-type"
          label={productTypeLabel}
          endpoint="/api/admin/product-types"
          value={productType}
          onChange={setProductType}
          required
          labels={{
            searchError: comboboxSearchError,
            quickAdd: comboboxQuickAdd,
            placeholder: comboboxSelectPlaceholder(productTypeLabel),
          }}
        />
      </Field>

      <Field label={genresLabel} htmlFor="genres">
        <MultiCombobox
          id="genres"
          label={genresLabel}
          endpoint="/api/admin/genres"
          selected={genres}
          onChange={setGenres}
          required
          labels={{
            ...multiComboboxLabels,
            placeholder: t("productForm.genresPlaceholder", locale),
          }}
        />
      </Field>

      <Field label={t("productForm.condition", locale)}>
        <div className="flex gap-2">
          {(["NEW", "SECONDHAND"] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCondition(c)}
              className={`rounded border px-3 py-1 text-sm ${
                condition === c
                  ? "border-admin-ink bg-admin-ink text-admin-bg"
                  : "border-admin-hairline"
              }`}
            >
              {conditionLabel(c, locale)}
            </button>
          ))}
        </div>
      </Field>

      <Field label={t("productForm.price", locale)} htmlFor="price">
        <input
          id="price"
          type="number"
          min="0"
          step="0.01"
          required
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          className="w-32 rounded border border-admin-hairline px-2 py-1 text-sm"
        />
      </Field>

      {product ? (
        <Field label={t("productForm.quantityInStock", locale)}>
          <p className="text-lg font-semibold tabular-nums">{quantity}</p>
          <p className="text-xs text-admin-ink-muted">
            {t("productForm.quantityHintEdit", locale)}
          </p>
          <div className="mt-1 flex items-center gap-2">
            <button
              type="button"
              onClick={handleSellOne}
              disabled={selling || quantity <= 0}
              className="rounded border border-admin-hairline px-2 py-1 text-xs hover:bg-admin-raised disabled:opacity-40"
            >
              {selling ? "…" : t("products.sellOne", locale)}
            </button>
            <button
              type="button"
              onClick={handlePlusOne}
              disabled={addingOne}
              className="rounded border border-admin-hairline px-2 py-1 text-xs hover:bg-admin-raised disabled:opacity-40"
            >
              {addingOne ? "…" : "+1"}
            </button>
            <AdjustStockForm productId={product.id} onAdjusted={setQuantity} locale={locale} />
          </div>
        </Field>
      ) : (
        <Field label={t("productForm.quantity", locale)} htmlFor="quantity">
          <input
            id="quantity"
            type="number"
            min="0"
            step="1"
            value={quantity}
            onChange={(e) => setQuantity(Math.max(0, Number(e.target.value) || 0))}
            className="w-24 rounded border border-admin-hairline px-2 py-1 text-sm"
          />
          <p className="text-xs text-admin-ink-muted">
            {t("productForm.quantityHintCreate", locale)}
          </p>
        </Field>
      )}

      {justAdded && (
        <p role="status" className="text-sm md:col-span-2">
          {t("products.added", locale)}: <strong>{justAdded.artist} — {justAdded.title}</strong>.{" "}
          <Link href={`/admin/catalog/${justAdded.id}/edit`} className="underline">
            {t("common.edit", locale)}
          </Link>
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-400 md:col-span-2">
          {error}
        </p>
      )}

      <div className="flex gap-2 md:col-span-2">
        <button
          type="submit"
          disabled={submitting}
          data-testid="product-form-submit"
          className="rounded bg-admin-ink transition-colors duration-150 ease-out hover:bg-signal px-4 py-2 text-sm font-medium text-admin-bg disabled:opacity-60"
        >
          {submitting
            ? t("common.saving", locale)
            : product
              ? t("common.saveChanges", locale)
              : t("products.addButton", locale)}
        </button>
        <button
          type="button"
          onClick={() => router.push("/admin/catalog")}
          className="rounded border border-admin-hairline px-4 py-2 text-sm"
        >
          {t("common.cancel", locale)}
        </button>
      </div>
    </form>
  );
}
