import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { z } from "@medusajs/framework/zod"
import { linkProductsToSalesChannelWorkflow } from "@medusajs/medusa/core-flows"
import { CATALOG_PAGE_DEFAULT, CATALOG_PAGE_MAX, sellerCatalog, sellerChannelId } from "../../seller-catalog"
import type { PostSellerProductsType } from "../../validators"

// GET /sellers/me/products (plan §9.5, TASKS P5-06): your products the
// seller can offer, with `selected` for those in their channel.
// A page of the list (F-216): up to 500 by default, 1000 at most; `count` is the total.
const Page = z
  .object({
    limit: z.coerce.number().int().min(1).max(CATALOG_PAGE_MAX).default(CATALOG_PAGE_DEFAULT),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict()

export const GET = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const parsed = Page.safeParse(req.query)
  if (!parsed.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")
    )
  }
  const channelId = await sellerChannelId(req.scope, req.auth_context.actor_id)
  const { products, count } = await sellerCatalog(req.scope, channelId, parsed.data)
  res.json({ products, count, limit: parsed.data.limit, offset: parsed.data.offset })
}

// POST /sellers/me/products: `add` / `remove` product IDs in the seller's
// channel. Only your published products can be added; anything else is
// refused, so a seller can't publish drafts or other channels' products.
export const POST = async (
  req: AuthenticatedMedusaRequest<PostSellerProductsType>,
  res: MedusaResponse
) => {
  const channelId = await sellerChannelId(req.scope, req.auth_context.actor_id)
  const add = [...new Set(req.validatedBody.add ?? [])]
  const remove = [...new Set(req.validatedBody.remove ?? [])]
  // Only the products being added are looked up (F-216), not the whole shop.
  const found = await sellerCatalog(req.scope, channelId, { only: add, limit: add.length || 1 })
  const offerable = new Set(found.products.map((product) => product.id))

  const unknown = add.filter((id) => !offerable.has(id))
  if (unknown.length) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `These products can't be offered: ${unknown.join(", ")}`
    )
  }
  if (add.some((id) => remove.includes(id))) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "A product can't be added and removed at once."
    )
  }

  if (add.length || remove.length) {
    await linkProductsToSalesChannelWorkflow(req.scope).run({
      input: { id: channelId, add, remove },
    })
  }
  const { products, count } = await sellerCatalog(req.scope, channelId, {
    limit: CATALOG_PAGE_DEFAULT,
  })
  res.json({ products, count, limit: CATALOG_PAGE_DEFAULT, offset: 0 })
}
