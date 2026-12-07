"use client"
import { formatDateTime } from "@/lib/util/format-date"

import { createQuoteMessage } from "@/lib/data/quotes"
import { StoreCreateQuoteMessage, StoreQuoteResponse } from "@/types/quote"
import { zodResolver } from "@hookform/resolvers/zod"
import { AdminOrderLineItem, AdminOrderPreview } from "@medusajs/types"
import { Button, clx, Container, Heading, Select, Textarea } from "@medusajs/ui"
import { useMemo, useState } from "react"
import { Controller, useForm } from "react-hook-form"
import { z } from "zod"
import { QuoteTableItem } from "./quote-table"

export const CreateQuoteMessageForm = z.object({
  text: z.string().min(1),
  item_id: z.string().nullish(),
})

const defaultValues = {
  text: "",
  item_id: undefined,
}

const QuoteMessages = ({
  quote,
  preview,
}: {
  quote: StoreQuoteResponse["quote"]
  preview: AdminOrderPreview
}) => {
  const {
    register,
    handleSubmit,
    formState: { errors },
    control,
    reset,
  } = useForm({
    defaultValues,
    resolver: zodResolver(CreateQuoteMessageForm),
  })

  const [isCreatingMessage, setIsCreatingMessage] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const handleCreateMessage = (data: StoreCreateQuoteMessage) => {
    setIsCreatingMessage(true)
    setSendError(null)
    createQuoteMessage(quote.id, data)
      .catch(() => ({ error: "Something went wrong. Please try again." }))
      .then((res) => {
        // Keep what was typed when the send failed (TASKS F-241).
        if (res.error) {
          setSendError(res.error)
          return
        }
        reset(defaultValues)
      })
      .finally(() => setIsCreatingMessage(false))
  }

  const originalItemsMap = useMemo(() => {
    return new Map<string, AdminOrderLineItem>(
      quote.draft_order?.items?.map((item: AdminOrderLineItem) => [
        item.id,
        item,
      ])
    )
  }, [quote.draft_order])

  const previewItemsMap = useMemo(() => {
    return new Map<string, AdminOrderPreview["items"][0]>(
      preview?.items?.map((item) => [item.id, item])
    )
  }, [preview])

  return (
    <Container className="divide-y divide-dashed p-0 ">
      <div className="flex items-center justify-between px-6 py-4">
        <Heading level="h3">Messages</Heading>
      </div>

      <div>
        {quote.messages?.map((message) => (
          <div
            key={message.id}
            className={clx("px-6 py-4 text-sm flex flex-col gap-y-2", {
              "!bg-ui-bg-subtle !inset-x-5 !inset-y-3": !!message.customer_id,
            })}
          >
            <div className="font-medium font-sans txt-compact-small text-ui-fg-subtle ">
              <span>
                {message.admin_id
                  ? [message.admin?.first_name, message.admin?.last_name]
                      .filter(Boolean)
                      .join(" ") || "Store"
                  : [message.customer?.first_name, message.customer?.last_name]
                      .filter(Boolean)
                      .join(" ") || "You"}
              </span>
              {(message as { created_at?: string }).created_at && (
                <span className="ml-2 font-normal text-ui-fg-muted">
                  {formatDateTime(
                    (message as { created_at?: string }).created_at
                  )}
                </span>
              )}
            </div>

            {!!message.item_id && (
              <div className="border border-dashed border-neutral-400 rounded-md my-2 px-4 py-2">
                <QuoteTableItem
                  key={message.item_id}
                  item={previewItemsMap.get(message.item_id)!}
                  originalItem={originalItemsMap.get(message.item_id)}
                  currencyCode={quote.draft_order.currency_code}
                />
              </div>
            )}

            <div>{message.text}</div>
          </div>
        ))}
      </div>

      <div className="px-4 pt-5 pb-3">
        <form
          onSubmit={handleSubmit(handleCreateMessage)}
          className="flex flex-col gap-y-3"
        >
          <div className="flex items-center gap-3">
            <div className="flex-1">
              <div className="flex items-center gap-x-1">
                <label className="font-sans txt-compact-small font-medium">
                  Pick Quote Item
                </label>
              </div>
              <span
                className="txt-small text-ui-fg-subtle"
                id=":r10:-form-item-description"
              >
                Select a quote item to write a message around
              </span>
            </div>
            <div className="flex-1">
              <Controller
                name="item_id"
                control={control}
                render={({ field: { onChange, ref, value, ...field } }) => (
                  <Select {...field} onValueChange={onChange} value={value}>
                    <Select.Trigger className="bg-ui-bg-base" ref={ref} aria-label="Quote item">
                      <Select.Value />
                      {value ? <Select.Value /> : "Select Item"}
                    </Select.Trigger>

                    <Select.Content>
                      {preview?.items?.map((l) => (
                        <Select.Item key={l.id} value={l.id}>
                          {l.variant_sku}
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select>
                )}
              />
              {errors.item_id?.message && <p>{errors.item_id?.message}</p>}
            </div>
          </div>

          <Textarea aria-label="Message" {...register("text")} />
          {errors.text?.message && <p>{errors.text?.message}</p>}
          {sendError && (
            <p role="alert" className="txt-small text-ui-fg-error" data-testid="quote-message-error">
              {sendError}
            </p>
          )}

          <Button
            size="small"
            type="submit"
            className="self-end"
            disabled={isCreatingMessage}
          >
            Send
          </Button>
        </form>
      </div>
    </Container>
  )
}

export default QuoteMessages
