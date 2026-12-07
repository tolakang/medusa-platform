import {
  createFindParams,
  createOperatorMap,
} from "@medusajs/medusa/api/utils/validators";
import { z } from "@medusajs/framework/zod";

export type AdminGetQuoteParamsType = z.infer<typeof AdminGetQuoteParams>;
export const AdminGetQuoteParams = createFindParams({
  limit: 15,
  offset: 0,
})
  .merge(
    z.object({
      q: z.string().optional(),
      id: z
        .union([z.string(), z.array(z.string()), createOperatorMap()])
        .optional(),
      draft_order_id: z
        .union([z.string(), z.array(z.string()), createOperatorMap()])
        .optional(),
      status: z
        .union([z.string(), z.array(z.string()), createOperatorMap()])
        .optional(),
      created_at: createOperatorMap().optional(),
      updated_at: createOperatorMap().optional(),
    })
  )
  .strict();

export type AdminSendQuoteType = z.infer<typeof AdminSendQuote>;
export const AdminSendQuote = z.object({}).strict();

export type AdminRejectQuoteType = z.infer<typeof AdminRejectQuote>;
export const AdminRejectQuote = z.object({}).strict();

const MAX_QUOTE_MESSAGE_LENGTH = 2000;

export type AdminCreateQuoteMessageType = z.infer<
  typeof AdminCreateQuoteMessage
>;
export const AdminCreateQuoteMessage = z
  .object({
    // F-232 (audit WA6): a message is a line or two of text, not a file.
    text: z.string().trim().min(1).max(MAX_QUOTE_MESSAGE_LENGTH),
    item_id: z.string().max(100).nullish(),
  })
  .strict();
