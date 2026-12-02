import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types"
import { useQueryClient } from "@tanstack/react-query"
import { KhAddressEditor } from "../components/kh-address-editor"
import { sdk } from "../lib/client"

// Cambodian shipping address of an order (TASKS F-113). Saves through
// POST /admin/orders/:id (sdk.admin.order.update, shipping_address); Medusa
// keeps the other address fields (name, phone) as they were.

const OrderKhAddressWidget = ({ data: order }: DetailWidgetProps<AdminOrder>) => {
  const queryClient = useQueryClient()
  return (
    <KhAddressEditor
      title="Cambodian shipping address"
      address={order.shipping_address}
      onSave={async (address) => {
        await sdk.admin.order.update(order.id, { shipping_address: address })
        await queryClient.invalidateQueries()
      }}
    />
  )
}

export const config = defineWidgetConfig({
  zone: "order.details.side",
})

export default OrderKhAddressWidget
