import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { AdminStockLocation, DetailWidgetProps } from "@medusajs/framework/types"
import { useQueryClient } from "@tanstack/react-query"
import { KhAddressEditor } from "../components/kh-address-editor"
import { sdk } from "../lib/client"

// Cambodian address for a stock location (TASKS F-113). Saves through
// POST /admin/stock-locations/:id (sdk.admin.stockLocation.update).

const LocationKhAddressWidget = ({ data: location }: DetailWidgetProps<AdminStockLocation>) => {
  const queryClient = useQueryClient()
  return (
    <KhAddressEditor
      title="Cambodian address"
      address={location.address}
      onSave={async (address) => {
        await sdk.admin.stockLocation.update(location.id, { address })
        await queryClient.invalidateQueries()
      }}
    />
  )
}

export const config = defineWidgetConfig({
  zone: "location.details.side",
})

export default LocationKhAddressWidget
