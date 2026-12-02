import LocalizedClientLink from "@/modules/common/components/localized-client-link"
import User from "@/modules/common/icons/user"
import { B2BCustomer } from "@/types/global"

export default function AccountButton({
  customer,
}: {
  customer: B2BCustomer | null
}) {
  return (
    <LocalizedClientLink
      className="flex gap-1.5 items-center rounded-2xl hover:bg-neutral-100 hover:text-ui-fg-base px-2 py-1"
      href="/account"
      aria-label={customer ? `Account (${customer.first_name ?? ""})` : "Log in"}
    >
      <User />
      <span className="hidden small:inline-block">
        {customer ? customer.first_name : "Log in"}
      </span>
    </LocalizedClientLink>
  )
}
