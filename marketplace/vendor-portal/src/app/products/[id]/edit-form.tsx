"use client"

import { useActionState, useState } from "react"
import { useKeptForm } from "@/components/use-kept-form"
import { deleteProduct, editProduct, type EditState } from "../actions"

export function EditProductForm({
  product,
  approvalRequired,
  currencies,
}: {
  product: {
    id: string
    title: string
    description: string | null
    status: string
    price?: { amount: number; currency_code: string } | null
    sku?: string | null
  }
  currencies: string[]
  // MARKETPLACE_REQUIRE_PRODUCT_APPROVAL: off, the vendor publishes its own edit.
  approvalRequired: boolean
}) {
  const [state, action, saving] = useActionState<EditState, FormData>(editProduct, {})
  const kept = useKeptForm(state, action)
  const [deleteState, deleteAction, deleting] = useActionState<EditState, FormData>(deleteProduct, {})
  const [confirmDelete, setConfirmDelete] = useState(false)
  return (
    <section className="card flex flex-col gap-4 p-4">
      <h2 className="font-semibold">Edit product</h2>
      <form ref={kept.ref} onSubmit={kept.onSubmit} className="flex flex-col gap-3">
        <input type="hidden" name="product_id" value={product.id} />
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">Name</span>
          <input className="field" name="title" required maxLength={200} defaultValue={product.title} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">Description</span>
          <textarea className="field" name="description" rows={4} maxLength={5000} defaultValue={product.description ?? ""} />
        </label>
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Price</span>
            <input className="field w-32" name="price" inputMode="decimal" defaultValue={product.price?.amount ?? ""} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Currency</span>
            <select className="field" name="currency" defaultValue={product.price?.currency_code ?? currencies[0] ?? "usd"}>
              {[...new Set([...(currencies.length ? currencies : ["usd"]), ...(product.price ? [product.price.currency_code] : [])])].map((c) => (
                <option key={c} value={c} disabled={currencies.length > 0 && !currencies.includes(c)}>
                  {c.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">SKU (optional)</span>
            <input className="field w-40" name="sku" maxLength={120} defaultValue={product.sku ?? ""} />
          </label>
        </div>
        {product.status === "published" && approvalRequired && (
          <p className="text-sm text-ui-fg-subtle">
            This product is on sale. Saving a change takes it off sale until the marketplace reviews it again.
          </p>
        )}
        {state.error && (
          <p role="alert" className="rounded-lg bg-ui-tag-red-bg px-3 py-2 text-sm text-ui-tag-red-text">
            {state.error}
          </p>
        )}
        {state.info && (
          <p role="status" className="rounded-lg bg-ui-tag-green-bg px-3 py-2 text-sm text-ui-tag-green-text">
            {state.info}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            className="btn-primary"
            type="submit"
            name="intent"
            value={approvalRequired ? "propose" : "publish"}
            disabled={saving}
          >
            {saving ? "Saving…" : approvalRequired ? "Save and send for review" : "Save and publish"}
          </button>
          <button className="btn-secondary" type="submit" name="intent" value="draft" disabled={saving}>
            Save as draft
          </button>
        </div>
      </form>
      <form action={deleteAction} className="flex flex-wrap items-center gap-2 border-t border-ui-border-base pt-4">
        <input type="hidden" name="product_id" value={product.id} />
        {confirmDelete ? (
          <>
            <span className="text-sm">Delete “{product.title}” for good?</span>
            <button className="btn-secondary" type="button" onClick={() => setConfirmDelete(false)}>
              Keep it
            </button>
            <button className="btn-primary bg-ui-tag-red-text" type="submit" disabled={deleting}>
              {deleting ? "Deleting…" : "Yes, delete"}
            </button>
          </>
        ) : (
          <button className="py-2 text-sm text-ui-tag-red-text" type="button" onClick={() => setConfirmDelete(true)}>
            Delete product
          </button>
        )}
        {deleteState.error && (
          <p role="alert" className="w-full rounded-lg bg-ui-tag-red-bg px-3 py-2 text-sm text-ui-tag-red-text">
            {deleteState.error}
          </p>
        )}
      </form>
    </section>
  )
}
