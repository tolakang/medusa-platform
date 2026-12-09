"use client"

import { Table, Text, clx } from "@modules/common/components/ui"
import { updateLineItem } from "@lib/data/cart"
import { HttpTypes } from "@medusajs/types"
import CartItemSelect from "@modules/cart/components/cart-item-select"
import ErrorMessage from "@modules/checkout/components/error-message"
import DeleteButton from "@modules/common/components/delete-button"
import LineItemOptions from "@modules/common/components/line-item-options"
import { extraFor, formatBookingRange, itemBooking } from "@lib/util/booking"
import HoldCountdown from "@modules/common/components/hold-countdown"
import LineItemPrice from "@modules/common/components/line-item-price"
import LineItemUnitPrice from "@modules/common/components/line-item-unit-price"
import LocalizedClientLink from "@modules/common/components/localized-client-link"
import Spinner from "@modules/common/icons/spinner"
import Thumbnail from "@modules/products/components/thumbnail"
import { useState } from "react"

type ItemProps = {
  item: HttpTypes.StoreCartLineItem
  type?: "full" | "preview"
  currencyCode: string
}

const Item = ({ item, type = "full", currencyCode }: ItemProps) => {
  const [updating, setUpdating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const booked = itemBooking(item)
  // An event package (TASKS P3-30): its line and its pieces stay together.
  const meta = (item.metadata ?? {}) as Record<string, unknown>
  const packageId = typeof meta.booking_package_id === "string" ? meta.booking_package_id : null
  const eventDate = typeof meta.booking_event_date === "string" ? meta.booking_event_date : null

  const changeQuantity = async (quantity: number) => {
    setError(null)
    setUpdating(true)

    await updateLineItem({
      lineId: item.id,
      quantity,
    })
      .catch((err) => {
        setError(err.message)
      })
      .finally(() => {
        setUpdating(false)
      })
  }

  // Stock-managed variants with allow_backorder off are capped at the stock
  // the store reports; everything else gets a sensible ceiling. The backend
  // still refuses a quantity it cannot fill.
  const MAX_CART_QUANTITY = 99
  const stock = item.variant?.inventory_quantity
  const maxQuantity = Math.max(
    item.quantity,
    item.variant?.manage_inventory && !item.variant?.allow_backorder && typeof stock === "number"
      ? Math.min(stock, MAX_CART_QUANTITY)
      : MAX_CART_QUANTITY
  )

  return (
    <Table.Row className="w-full" data-testid="product-row">
      <Table.Cell className="!pl-0 p-4 w-24">
        <LocalizedClientLink
          href={`/products/${item.product_handle}`}
          aria-label={item.product_title ?? undefined}
          className={clx("flex", {
            "w-16": type === "preview",
            "small:w-24 w-12": type === "full",
          })}
        >
          <Thumbnail
            thumbnail={item.thumbnail}
            images={item.variant?.product?.images}
            size="square"
          />
        </LocalizedClientLink>
      </Table.Cell>

      <Table.Cell className="text-left">
        <Text
          className="txt-medium-plus text-ui-fg-base"
          data-testid="product-title"
        >
          {item.product_title}
        </Text>
        {/* A booking reads as the service, not "Variant: 30 min". */}
        {booked ? (
          item.variant?.title && (
            <Text className="txt-small text-ui-fg-subtle" data-testid="product-variant">
              {item.variant.title}
            </Text>
          )
        ) : (
          <LineItemOptions variant={item.variant} data-testid="product-variant" />
        )}
        {eventDate && (
          <Text className="txt-small text-ui-fg-subtle" data-testid="product-package">
            Event package on{" "}
            {new Date(`${eventDate}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}
          </Text>
        )}
        {packageId && !eventDate && (
          <Text className="txt-small text-ui-fg-subtle" data-testid="product-package-piece">
            Part of your event package
          </Text>
        )}
        {extraFor(item) && (
          <Text className="txt-small text-ui-fg-subtle" data-testid="product-extra">
            Extra with your booking
          </Text>
        )}
        {booked && (
          <Text className="txt-small text-ui-fg-subtle" data-testid="product-booking">
            {booked.wholeDays ? booked.resource ?? "" : formatBookingRange(booked.starts_at, booked.ends_at, booked.timezone)}
            {!booked.wholeDays && booked.resource ? ` with ${booked.resource}` : ""}
            {booked.trip ? <span className="block" data-testid="product-booking-trip">{booked.trip}</span> : null}
            {booked.seats > 1 ? <span className="block" data-testid="product-booking-seats">{booked.seats} seats</span> : null}
            {booked.address ? (
              <span className="block" data-testid="product-booking-address">
                {booked.dropoff ? `From: ${booked.address}` : `At: ${booked.address}`}
              </span>
            ) : null}
            {booked.dropoff ? <span className="block" data-testid="product-booking-dropoff">To: {booked.dropoff}</span> : null}
            <HoldCountdown bookingId={item.metadata?.booking_id as string | undefined} />
          </Text>
        )}
      </Table.Cell>

      {type === "full" && (
        <Table.Cell>
          <div className="flex gap-2 items-center w-28">
            <DeleteButton id={item.id} data-testid="product-delete-button" />
            {/* A booking is one place (TASKS F-045): no quantity to change. */}
            {!booked && !packageId && (
            <CartItemSelect
              value={item.quantity}
              onChange={(value) => changeQuantity(parseInt(value.target.value))}
              className="w-16 h-11 p-4"
              aria-label={`Quantity of ${item.product_title ?? item.title ?? "item"}`}
              data-testid="product-select-button"
            >
              {Array.from(
                {
                  length: maxQuantity,
                },
                (_, i) => (
                  <option value={i + 1} key={i}>
                    {i + 1}
                  </option>
                )
              )}

            </CartItemSelect>
            )}
            {updating && <Spinner />}
          </div>
          <ErrorMessage error={error} data-testid="product-error-message" />
        </Table.Cell>
      )}

      {type === "full" && (
        <Table.Cell className="hidden small:table-cell">
          <LineItemUnitPrice
            item={item}
            style="tight"
            currencyCode={currencyCode}
          />
        </Table.Cell>
      )}

      <Table.Cell className="!pr-0">
        <span
          className={clx("!pr-0", {
            "flex flex-col items-end h-full justify-center": type === "preview",
          })}
        >
          {type === "preview" && (
            <span className="flex gap-x-1 ">
              <Text className="text-ui-fg-muted">{item.quantity}x </Text>
              <LineItemUnitPrice
                item={item}
                style="tight"
                currencyCode={currencyCode}
              />
            </span>
          )}
          <LineItemPrice
            item={item}
            style="tight"
            currencyCode={currencyCode}
          />
        </span>
      </Table.Cell>
    </Table.Row>
  )
}

export default Item
