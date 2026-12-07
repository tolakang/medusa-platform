"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { productBody, stockQuantity } from "@/lib/format"
import { backendFetch } from "@/lib/server/medusa"
import { actionFailure, requireVendor } from "@/lib/server/vendor"

export type ProductFormState = { error?: string; info?: string }

// TASKS P6-09: a vendor adds a product (POST /vendors/products, P6-04). It
// stays unpublished until the marketplace publishes it.
export async function addProduct(_: ProductFormState, form: FormData): Promise<ProductFormState> {
  const { token } = await requireVendor()
  const body = productBody({
    title: String(form.get("title") ?? ""),
    description: String(form.get("description") ?? ""),
    price: String(form.get("price") ?? ""),
    currency: String(form.get("currency") ?? "usd"),
    sku: String(form.get("sku") ?? ""),
    status: String(form.get("status") ?? "draft"),
    track_stock: form.get("track_stock") === "on",
    stock: String(form.get("stock") ?? ""),
  })
  if (typeof body === "string") {
    return { error: body }
  }
  const result = await backendFetch("/vendors/products", { token, method: "POST", body })
  if (!result.ok) {
    return { error: actionFailure(result) }
  }
  revalidatePath("/products")
  return {
    info:
      body.status === "proposed"
        ? `"${body.title}" is sent for review. The marketplace publishes it.`
        : `"${body.title}" is saved as a draft.`,
  }
}

export type StockState = { error?: string; saved?: number }

// TASKS P6-15 (owner, F-080): the vendor sets how many it has in stock
// (POST /vendors/products/:id/stock, its own location).
export async function setProductStock(_: StockState, form: FormData): Promise<StockState> {
  const { token } = await requireVendor()
  const id = String(form.get("product_id") ?? "")
  if (!/^prod_[A-Za-z0-9]+$/.test(id)) {
    return { error: "Unknown product." }
  }
  const quantity = stockQuantity(String(form.get("quantity") ?? ""))
  if (typeof quantity === "string") {
    return { error: quantity }
  }
  const result = await backendFetch(`/vendors/products/${id}/stock`, {
    token,
    method: "POST",
    body: { quantity },
  })
  if (!result.ok) {
    return { error: actionFailure(result) }
  }
  revalidatePath("/products")
  return { saved: quantity }
}

// Edit or delete a product that isn't on sale yet (gap review 2026-11-24):
// POST / DELETE /vendors/products/:id.
export type EditState = { error?: string; info?: string }

export async function editProduct(_: EditState, form: FormData): Promise<EditState> {
  const { token } = await requireVendor()
  const id = String(form.get("product_id") ?? "")
  if (!/^prod_[A-Za-z0-9]+$/.test(id)) {
    return { error: "Unknown product." }
  }
  const title = String(form.get("title") ?? "").trim()
  if (!title) {
    return { error: "Give the product a name." }
  }
  const intent = form.get("intent")
  const status = intent === "publish" ? "published" : intent === "propose" ? "proposed" : "draft"
  // Price, currency and SKU can change too (bug 2026-11-25).
  const currency = String(form.get("currency") ?? "").trim().toLowerCase()
  const priceText = String(form.get("price") ?? "").trim()
  let price: { amount: number; currency_code: string } | undefined
  if (priceText) {
    const amount = Number(priceText)
    if (!Number.isFinite(amount) || amount <= 0 || !/^[a-z]{3}$/.test(currency)) {
      return { error: "Enter a price above 0 and choose a currency." }
    }
    price = { amount: currency === "khr" ? Math.round(amount) : Math.round(amount * 100) / 100, currency_code: currency }
  }
  const sku = form.has("sku") ? String(form.get("sku") ?? "").trim() : undefined
  const result = await backendFetch(`/vendors/products/${id}`, {
    token,
    method: "POST",
    body: {
      title,
      description: String(form.get("description") ?? "").trim(),
      status,
      ...(price ? { price } : {}),
      ...(sku !== undefined ? { sku: sku || null } : {}),
    },
  })
  if (!result.ok) {
    return { error: actionFailure(result) }
  }
  revalidatePath("/products")
  return {
    info:
      status === "published"
        ? "Saved and published."
        : status === "proposed"
          ? "Saved and sent for review."
          : "Saved as a draft.",
  }
}

export async function deleteProduct(_: EditState, form: FormData): Promise<EditState> {
  const { token } = await requireVendor()
  const id = String(form.get("product_id") ?? "")
  if (!/^prod_[A-Za-z0-9]+$/.test(id)) {
    return { error: "Unknown product." }
  }
  // A refused delete (published meanwhile, gone, network) used to land on the
  // list as if it had worked.
  const result = await backendFetch(`/vendors/products/${id}`, { token, method: "DELETE" })
  if (!result.ok) {
    return { error: actionFailure(result) }
  }
  revalidatePath("/products")
  redirect("/products")
}
