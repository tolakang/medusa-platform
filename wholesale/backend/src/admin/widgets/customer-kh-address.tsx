import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { AdminCustomer, DetailWidgetProps } from "@medusajs/framework/types"
import { useQueryClient } from "@tanstack/react-query"
import { KhAddressEditor } from "../components/kh-address-editor"
import { sdk } from "../lib/client"

// Cambodian address of a customer (TASKS F-113): edits the default shipping
// address (else the first), or adds one when the customer has none.
// sdk.admin.customer.updateAddress / createAddress.

const CustomerKhAddressWidget = ({ data: customer }: DetailWidgetProps<AdminCustomer>) => {
  const queryClient = useQueryClient()
  const addresses = customer.addresses ?? []
  const current = addresses.find((a) => a.is_default_shipping) ?? addresses[0]

  return (
    <KhAddressEditor
      key={current?.id ?? "new"}
      title={current ? "Cambodian address" : "Add a Cambodian address"}
      address={current}
      onSave={async (address) => {
        if (current) {
          await sdk.admin.customer.updateAddress(customer.id, current.id, address)
        } else {
          await sdk.admin.customer.createAddress(customer.id, {
            ...address,
            first_name: customer.first_name ?? undefined,
            last_name: customer.last_name ?? undefined,
            phone: customer.phone ?? undefined,
            is_default_shipping: true,
          })
        }
        await queryClient.invalidateQueries()
      }}
    />
  )
}

export const config = defineWidgetConfig({
  zone: "customer.details",
})

export default CustomerKhAddressWidget
