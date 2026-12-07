import { z } from "@medusajs/framework/zod"
import { isWebUrl, WEB_URL_MESSAGE } from "@medusa-platform/medusa-core/lib/web-url"

// POST /vendors/products (F-192): what a vendor may send when it adds a
// product. It used to be Medusa's whole admin body (AdminCreateProduct),
// which also takes `is_giftcard`, `shipping_profile_id`, `sales_channels`,
// `collection_id`, `categories`, `tags`, `metadata`, `external_id`, prices
// with rules, inventory links and more. A vendor sells a plain product: the
// marketplace sets the shipping profile, the sales channel and the rest.
// `.strict()` refuses anything else with a 400 instead of ignoring it.
const price = z
  .object({
    amount: z.number().positive().max(1_000_000_000),
    currency_code: z.string().regex(/^[a-zA-Z]{3}$/),
  })
  .strict()

const httpsUrl = z.string().trim().url().max(2048).refine(isWebUrl, WEB_URL_MESSAGE).refine((u) => u.startsWith("https://"), "Use an https:// link.")

const variant = z
  .object({
    title: z.string().trim().min(1).max(200),
    sku: z.string().trim().min(1).max(120).optional(),
    manage_inventory: z.boolean().optional(),
    options: z.record(z.string().max(100), z.string().trim().min(1).max(100)),
    prices: z.array(price).min(1).max(20),
  })
  .strict()

export const PostVendorProductCreate = z
  .object({
    title: z.string().trim().min(1).max(200),
    subtitle: z.string().trim().max(200).optional(),
    description: z.string().trim().max(5000).optional(),
    // draft, proposed or published (vendorProductStatus decides which).
    status: z.string().max(20).optional(),
    options: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(100),
            values: z.array(z.string().trim().min(1).max(100)).min(1).max(100),
          })
          .strict()
      )
      .min(1)
      .max(3),
    variants: z.array(variant).min(1).max(100),
    thumbnail: httpsUrl.optional(),
    images: z.array(z.object({ url: httpsUrl }).strict()).max(20).optional(),
    // Starting stock (F-080); the route checks it is a whole number.
    additional_data: z.object({ stock_quantity: z.unknown().optional() }).strict().optional(),
  })
  .strict()

export type PostVendorProductCreateType = z.infer<typeof PostVendorProductCreate>
