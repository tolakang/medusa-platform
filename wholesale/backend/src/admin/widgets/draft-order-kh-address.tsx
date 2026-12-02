import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { AdminDraftOrder, DetailWidgetProps } from "@medusajs/framework/types"
import { useQueryClient } from "@tanstack/react-query"
import { KhAddressEditor } from "../components/kh-address-editor"
import { sdk } from "../lib/client"

// Cambodian shipping address of a draft order (TASKS F-113). Saves through
// POST /admin/draft-orders/:id (sdk.admin.draftOrder.update, shipping_address).

const DraftOrderKhAddressWidget = ({ data: draft }: DetailWidgetProps<AdminDraftOrder>) => {
  const queryClient = useQueryClient()
  return (
    <KhAddressEditor
      title="Cambodian shipping address"
      address={draft.shipping_address}
      onSave={async (address) => {
        await sdk.admin.draftOrder.update(draft.id, { shipping_address: address })
        await queryClient.invalidateQueries()
      }}
    />
  )
}

export const config = defineWidgetConfig({
  zone: "draft_order.details.side",
})

export default DraftOrderKhAddressWidget
